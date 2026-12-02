import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { BillCheckEntity } from '../../../infrastructure/persistence/entities/bill-check.entity';
import { PurchaseEntity } from '../../../infrastructure/persistence/entities/purchase.entity';
import { VendorEntity } from '../../../infrastructure/persistence/entities/vendor.entity';
import {
  BILL_CHECKS_PURCHASE_REPOSITORY,
  BILL_CHECKS_REPOSITORY,
  BILL_CHECKS_VENDOR_REPOSITORY,
  IBillChecksPurchaseRepository,
  IBillChecksRepository,
  IBillChecksVendorRepository,
} from './i-bill-checks.repository';
import {
  BillCheckDocumentsModel,
  BillCheckDocumentIdsModel,
  BillCheckReportQueryModel,
  BillCheckReviewModel,
  CreateBillCheckModel,
  ListBillChecksModel,
  NewBillDocumentModel,
  ReopenBillCheckModel,
  RestartBillReviewModel,
  UpdateBillCheckDetailsModel,
} from './models/bill-check-requests.model';
import {
  billDiscrepancies,
  emptyBillReview,
  reviewFromBillExtraction,
  summarizeBillDiscrepancies,
  validateBillReview,
  verifyBillReview,
} from './bill-check-calculation';

const FILE_LIMIT = 25 * 1024 * 1024;
const GRANT_LIFETIME_SECONDS = 10 * 60;
const VIEW_LIFETIME_SECONDS = 10 * 60;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

type HistoryAction =
  | 'created'
  | 'uploaded'
  | 'extraction_started'
  | 'extraction_succeeded'
  | 'extraction_failed'
  | 'manual_entry'
  | 'review_saved'
  | 'review_restarted'
  | 'details_changed'
  | 'verified'
  | 'reopened';

@Injectable()
export class BillChecksService {
  constructor(
    @Inject(BILL_CHECKS_REPOSITORY) private readonly checks: IBillChecksRepository,
    @Inject(BILL_CHECKS_VENDOR_REPOSITORY) private readonly vendors: IBillChecksVendorRepository,
    @Inject(BILL_CHECKS_PURCHASE_REPOSITORY) private readonly purchases: IBillChecksPurchaseRepository,
  ) {}

  async list(shopId: string, query: ListBillChecksModel) {
    const records = await this.checks.find({
      where: {
        shopId,
        ...(query.vendorId ? { vendorId: query.vendorId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      order: { createdAt: 'DESC' },
    });
    const search = query.search?.trim().toLocaleLowerCase();
    const filtered = records.filter((check) => {
      const review = asObject(check.review);
      const billed = asObject(review.billed);
      const billDate =
        typeof billed.billDate === 'string' ? billed.billDate : check.createdAt.toISOString().slice(0, 10);
      if (
        search &&
        !check.vendorName.toLocaleLowerCase().includes(search) &&
        !String(billed.billNumber ?? '')
          .toLocaleLowerCase()
          .includes(search)
      )
        return false;
      if (query.dateFrom && billDate < query.dateFrom) return false;
      if (query.dateTo && billDate > query.dateTo) return false;
      if (query.hasDiscrepancy === 'true' && summarizeBillDiscrepancies(billDiscrepancies(check.review)).count === 0)
        return false;
      if (query.hasDiscrepancy === 'false' && summarizeBillDiscrepancies(billDiscrepancies(check.review)).count > 0)
        return false;
      return true;
    });
    const totalItems = filtered.length;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      items: filtered.slice((page - 1) * limit, page * limit).map((check) => this.listItem(check)),
      meta: { page, limit, totalItems, totalPages: Math.ceil(totalItems / limit) },
    };
  }

  async report(shopId: string, query: BillCheckReportQueryModel) {
    const records = await this.checks.find({
      where: { shopId, ...(query.vendorId ? { vendorId: query.vendorId } : {}) },
      order: { createdAt: 'DESC' },
    });
    const selected = records.filter((check) => {
      const billed = asObject(asObject(check.review).billed);
      const billDate =
        typeof billed.billDate === 'string' ? billed.billDate : check.createdAt.toISOString().slice(0, 10);
      return (!query.dateFrom || billDate >= query.dateFrom) && (!query.dateTo || billDate <= query.dateTo);
    });
    const verified = selected.filter((check) => check.status === 'verified');
    const totals = {
      verifiedBills: 0,
      billsWithDiscrepancy: 0,
      discrepancyCount: 0,
      overbilled: 0,
      underbilled: 0,
      net: 0,
      weightVarianceGrams: 0,
    };
    const byVendor = new Map<string, Record<string, unknown>>();
    const byType = new Map<string, { type: string; count: number; overbilled: number; underbilled: number }>();
    for (const check of verified) {
      const differences = billDiscrepancies(check.review);
      const summary = summarizeBillDiscrepancies(differences);
      totals.verifiedBills += 1;
      if (summary.count) totals.billsWithDiscrepancy += 1;
      totals.discrepancyCount += summary.count;
      totals.overbilled += summary.overbilled;
      totals.underbilled += summary.underbilled;
      totals.net += summary.net;
      totals.weightVarianceGrams += summary.weightVarianceGrams;
      const row = (byVendor.get(check.vendorId) as Record<string, unknown> | undefined) ?? {
        vendorId: check.vendorId,
        vendorName: check.vendorName,
        verifiedBills: 0,
        billsWithDiscrepancy: 0,
        discrepancyCount: 0,
        overbilled: 0,
        underbilled: 0,
        net: 0,
        weightVarianceGrams: 0,
        lastBillDate: null,
      };
      row.verifiedBills = Number(row.verifiedBills) + 1;
      if (summary.count) row.billsWithDiscrepancy = Number(row.billsWithDiscrepancy) + 1;
      row.discrepancyCount = Number(row.discrepancyCount) + summary.count;
      row.overbilled = Number(row.overbilled) + summary.overbilled;
      row.underbilled = Number(row.underbilled) + summary.underbilled;
      row.net = Number(row.net) + summary.net;
      row.weightVarianceGrams = Number(row.weightVarianceGrams) + summary.weightVarianceGrams;
      const billDate = asObject(asObject(check.review).billed).billDate;
      const date = typeof billDate === 'string' ? billDate : check.createdAt.toISOString().slice(0, 10);
      if (typeof row.lastBillDate !== 'string' || date > row.lastBillDate) row.lastBillDate = date;
      byVendor.set(check.vendorId, row);
      for (const difference of differences) {
        const typeRow = byType.get(difference.type) ?? {
          type: difference.type,
          count: 0,
          overbilled: 0,
          underbilled: 0,
        };
        typeRow.count += 1;
        if (difference.amount !== null && difference.amount > 0) typeRow.overbilled += difference.amount;
        if (difference.amount !== null && difference.amount < 0) typeRow.underbilled -= difference.amount;
        byType.set(difference.type, typeRow);
      }
    }
    const pending: Record<string, number> = {};
    for (const check of selected) {
      if (check.status !== 'verified') pending[check.status] = (pending[check.status] ?? 0) + 1;
    }
    const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const vendors = [...byVendor.values()]
      .map((row) => ({
        ...row,
        overbilled: round2(Number(row.overbilled)),
        underbilled: round2(Number(row.underbilled)),
        net: round2(Number(row.net)),
        weightVarianceGrams: Math.round((Number(row.weightVarianceGrams) + Number.EPSILON) * 1000) / 1000,
      }))
      .sort((a, b) => Number(b.overbilled) - Number(a.overbilled));
    return {
      totals: {
        ...totals,
        overbilled: round2(totals.overbilled),
        underbilled: round2(totals.underbilled),
        net: round2(totals.net),
        weightVarianceGrams: Math.round((totals.weightVarianceGrams + Number.EPSILON) * 1000) / 1000,
      },
      byType: [...byType.values()].map((item) => ({
        ...item,
        overbilled: round2(item.overbilled),
        underbilled: round2(item.underbilled),
      })),
      vendors,
      pending,
    };
  }

  async duplicates(shopId: string, hashes: string[]) {
    if (hashes.length > 10) throw new BadRequestException('At most 10 file hashes can be checked at once.');
    const records = await this.checks.find({ where: { shopId } });
    const requested = new Set(hashes.map((hash) => hash.toLowerCase()));
    return records.flatMap((check) =>
      check.documents.flatMap((document) => {
        const sha256 = String(document.sha256 ?? '').toLowerCase();
        if (!requested.has(sha256)) return [];
        return [
          {
            sha256,
            billCheckId: check.id,
            vendorName: check.vendorName,
            billNumber: asObject(asObject(check.review).billed).billNumber ?? null,
            status: check.status,
            createdAt: check.createdAt,
          },
        ];
      }),
    );
  }

  async create(shopId: string, actorId: string, actorName: string | null, input: CreateBillCheckModel) {
    this.validateDocuments(input.documents);
    this.workerBase();
    this.workerSecret();
    const vendor = await this.vendors.findOne({ where: { id: input.vendorId, shopId } });
    if (!vendor) throw new NotFoundException('Vendor not found.');
    let purchase: PurchaseEntity | null = null;
    if (input.purchaseId) {
      purchase = await this.purchases.findOne({ where: { id: input.purchaseId, shopId, vendorId: vendor.id } });
      if (!purchase) throw new BadRequestException('Purchase order must belong to this vendor and shop.');
    }
    const now = new Date();
    const entity = this.checks.create({
      shopId,
      vendorId: vendor.id,
      vendorName: vendor.name,
      purchaseId: purchase?.id ?? null,
      purchaseNumber: purchase?.purchaseNumber ?? null,
      status: 'uploaded',
      revision: 1,
      failureReason: null,
      documents: input.documents.map((doc) => ({
        id: randomUUID(),
        ...doc,
        status: 'pending',
        pageCount: doc.contentType === 'application/pdf' ? null : 1,
        uploadedAt: null,
      })),
      extractions: [],
      review: null,
      history: [],
      createdBy: actorId,
      createdByName: actorName,
      verifiedByName: null,
      verifiedAt: null,
    });
    this.addHistory(entity, 'created', actorName);
    await this.checks.save(entity);
    const uploads = await this.uploadGrants(
      entity,
      entity.documents.map((d) => String(d.id)),
    );
    return { billCheck: this.present(entity), uploads };
  }

  async get(shopId: string, id: string) {
    return this.present(await this.find(shopId, id));
  }

  async historyFor(shopId: string, id: string) {
    const check = await this.find(shopId, id);
    return check.history;
  }

  async uploadGrantsFor(shopId: string, id: string, input: BillCheckDocumentIdsModel) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Verified bill checks cannot receive more files.');
    const allowed = new Set(check.documents.filter((doc) => doc.status === 'pending').map((doc) => String(doc.id)));
    if (input.documentIds.some((documentId) => !allowed.has(documentId))) {
      throw new BadRequestException('Upload grants can only be issued for pending documents in this bill check.');
    }
    return this.uploadGrants(check, input.documentIds);
  }

  async completeUploads(shopId: string, id: string, actorName: string | null, input: BillCheckDocumentsModel) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Verified bill checks cannot be changed.');
    const selected = new Set(input.documentIds);
    if (
      !input.documentIds.length ||
      input.documentIds.some((documentId) => !check.documents.some((doc) => doc.id === documentId))
    ) {
      throw new BadRequestException('One or more documents do not belong to this bill check.');
    }
    const pendingIds = check.documents
      .filter((doc) => selected.has(String(doc.id)) && doc.status === 'pending')
      .map((doc) => String(doc.id));
    if (pendingIds.length) {
      const stored = await this.verifyStoredObjects(check, pendingIds);
      check.documents = check.documents.map((doc) =>
        pendingIds.includes(String(doc.id))
          ? {
              ...doc,
              status: 'uploaded',
              uploadedAt: new Date().toISOString(),
              pageCount: stored.get(String(doc.id)) ?? doc.pageCount,
            }
          : doc,
      );
      check.revision += 1;
      this.addHistory(check, 'uploaded', actorName);
      await this.checks.save(check);
    }
    if (
      input.startExtraction &&
      check.status !== 'extracting' &&
      check.documents.every((doc) => doc.status === 'uploaded')
    ) {
      await this.enqueueExtraction(check);
      check.status = 'extracting';
      check.failureReason = null;
      check.revision += 1;
      this.addHistory(check, 'extraction_started', actorName);
      await this.checks.save(check);
    }
    return this.present(check);
  }

  async documentUrl(
    shopId: string,
    id: string,
    documentId: string,
    page: string | undefined,
    original: string | undefined,
  ) {
    const check = await this.find(shopId, id);
    const document = check.documents.find((item) => item.id === documentId);
    if (!document) throw new NotFoundException('Bill document not found.');
    if (document.status !== 'uploaded') throw new ConflictException('This file has not finished uploading.');
    const pageNumber = original === '1' ? null : Number(page ?? 1);
    const pageCount = typeof document.pageCount === 'number' ? document.pageCount : null;
    if (
      pageNumber !== null &&
      (!Number.isInteger(pageNumber) || pageNumber < 1 || (pageCount !== null && pageNumber > pageCount))
    ) {
      throw new BadRequestException('Invalid document page.');
    }
    const expiresAt = new Date(Date.now() + VIEW_LIFETIME_SECONDS * 1000);
    const token = this.signedToken({
      purpose: 'view',
      shopId,
      billCheckId: id,
      documentId,
      page: pageNumber,
      original: original === '1',
      exp: Math.floor(expiresAt.getTime() / 1000),
    });
    const base = this.workerBase();
    const path =
      original === '1'
        ? `/file/${encodeURIComponent(documentId)}`
        : `/render/${encodeURIComponent(documentId)}/${pageNumber}`;
    return {
      url: `${base}${path}?token=${encodeURIComponent(token)}`,
      expiresAt: expiresAt.toISOString(),
      contentType:
        original === '1'
          ? String(document.contentType)
          : document.contentType === 'application/pdf'
            ? 'image/png'
            : document.contentType,
    };
  }

  async extract(shopId: string, id: string, actorName: string | null) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Reopen the bill check before reading it again.');
    if (!check.documents.some((doc) => doc.status === 'uploaded'))
      throw new ConflictException('Upload at least one file before reading the bill.');
    await this.enqueueExtraction(check);
    check.status = 'extracting';
    check.failureReason = null;
    check.revision += 1;
    this.addHistory(check, 'extraction_started', actorName);
    await this.checks.save(check);
    return this.present(check);
  }

  async manual(shopId: string, id: string, actorName: string | null) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Reopen the bill check before editing it.');
    check.review ??= emptyBillReview();
    check.status = 'needs_review';
    check.failureReason = null;
    check.revision += 1;
    this.addHistory(check, 'manual_entry', actorName);
    await this.checks.save(check);
    return this.present(check);
  }

  async saveReview(shopId: string, id: string, actorName: string | null, input: BillCheckReviewModel, verify: boolean) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Reopen the bill check before editing it.');
    if (input.revision !== check.revision)
      throw new ConflictException({ message: 'Someone else saved this bill check', code: 'REVISION_CONFLICT' });
    const review = validateBillReview(input.review);
    if (verify) {
      const result = verifyBillReview(review);
      if (result.blockers.length)
        throw new BadRequestException({
          message: 'This bill check cannot be verified yet.',
          blockers: result.blockers,
        });
    }
    const changes = this.diff(check.review ?? emptyBillReview(), review);
    const expectedRevision = check.revision;
    check.review = review;
    check.revision += 1;
    check.failureReason = null;
    if (verify) {
      check.status = 'verified';
      check.verifiedAt = new Date();
      check.verifiedByName = actorName;
      this.addHistory(check, 'review_saved', actorName, null, changes);
      this.addHistory(check, 'verified', actorName);
    } else {
      check.status = 'needs_review';
      this.addHistory(check, 'review_saved', actorName, null, changes);
    }
    const result = await this.checks.update(
      { id, shopId, revision: expectedRevision },
      {
        review: check.review,
        revision: check.revision,
        failureReason: check.failureReason,
        status: check.status,
        verifiedAt: check.verifiedAt,
        verifiedByName: check.verifiedByName,
        history: check.history,
      },
    );
    if (!result.affected) {
      throw new ConflictException({ message: 'Someone else saved this bill check', code: 'REVISION_CONFLICT' });
    }
    return this.present(await this.find(shopId, id));
  }

  async restartReview(shopId: string, id: string, actorName: string | null, input: RestartBillReviewModel) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Reopen the bill check before editing it.');
    const extraction = check.extractions.find((item) => item.id === input.extractionId && item.status === 'succeeded');
    if (!extraction) throw new NotFoundException('Successful extraction not found.');
    check.review = validateBillReview(reviewFromBillExtraction(extraction));
    check.status = 'needs_review';
    check.failureReason = null;
    check.revision += 1;
    this.addHistory(check, 'review_restarted', actorName, 'Review restarted from OCR');
    await this.checks.save(check);
    return this.present(check);
  }

  async reopen(shopId: string, id: string, actorName: string | null, input: ReopenBillCheckModel) {
    const check = await this.find(shopId, id);
    if (check.status !== 'verified') throw new ConflictException('Only verified bill checks can be reopened.');
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required to reopen a verified bill check.');
    check.status = 'needs_review';
    check.verifiedAt = null;
    check.verifiedByName = null;
    check.revision += 1;
    this.addHistory(check, 'reopened', actorName, reason);
    await this.checks.save(check);
    return this.present(check);
  }

  async updateDetails(shopId: string, id: string, actorName: string | null, input: UpdateBillCheckDetailsModel) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified')
      throw new ConflictException('Reopen the bill check before changing its vendor or purchase.');
    const beforeVendor = check.vendorName;
    const beforeVendorId = check.vendorId;
    const beforePurchaseId = check.purchaseId;
    const beforePurchase = check.purchaseNumber;
    if (input.vendorId) {
      const vendor = await this.vendors.findOne({ where: { id: input.vendorId, shopId } });
      if (!vendor) throw new NotFoundException('Vendor not found.');
      check.vendorId = vendor.id;
      check.vendorName = vendor.name;
      if (vendor.id !== beforeVendorId && input.purchaseId === undefined) {
        check.purchaseId = null;
        check.purchaseNumber = null;
      }
    }
    if (input.purchaseId !== undefined) {
      if (input.purchaseId === null) {
        check.purchaseId = null;
        check.purchaseNumber = null;
      } else {
        const purchase = await this.purchases.findOne({
          where: { id: input.purchaseId, shopId, vendorId: check.vendorId },
        });
        if (!purchase) throw new BadRequestException('Purchase order must belong to this vendor and shop.');
        check.purchaseId = purchase.id;
        check.purchaseNumber = purchase.purchaseNumber;
      }
    }
    const changes: { path: string; from: unknown; to: unknown }[] = [];
    if (beforeVendorId !== check.vendorId) changes.push({ path: 'vendorId', from: beforeVendorId, to: check.vendorId });
    if (beforeVendor !== check.vendorName)
      changes.push({ path: 'vendorName', from: beforeVendor, to: check.vendorName });
    if (beforePurchaseId !== check.purchaseId)
      changes.push({ path: 'purchaseId', from: beforePurchaseId, to: check.purchaseId });
    if (beforePurchase !== check.purchaseNumber)
      changes.push({ path: 'purchaseNumber', from: beforePurchase, to: check.purchaseNumber });
    if (changes.length) {
      check.revision += 1;
      this.addHistory(check, 'details_changed', actorName, null, changes);
      await this.checks.save(check);
    }
    return this.present(check);
  }

  async delete(shopId: string, id: string) {
    const check = await this.find(shopId, id);
    if (check.status === 'verified') throw new ConflictException('Verified bill checks cannot be deleted.');
    await this.callWorker('/internal/delete-documents', {
      shopId,
      billCheckId: id,
      documentIds: check.documents.map((doc) => String(doc.id)),
    });
    await this.checks.delete({ id, shopId });
  }

  async receiveExtraction(id: string, jobId: string, extractionValue: unknown) {
    if (typeof jobId !== 'string' || jobId.length > 200) throw new BadRequestException('Invalid extraction job id.');
    const incoming = asObject(extractionValue);
    if (!['succeeded', 'failed'].includes(String(incoming.status)))
      throw new BadRequestException('Invalid extraction status.');
    if (incoming.status === 'succeeded' && (!incoming.header || !Array.isArray(incoming.lines))) {
      throw new BadRequestException('Successful extraction must include a header and line array.');
    }
    const extraction: Record<string, unknown> = {
      ...incoming,
      id: randomUUID(),
      workerJobId: jobId,
      createdAt: new Date().toISOString(),
      provider: String(incoming.provider ?? 'worker'),
      error: typeof incoming.error === 'string' ? incoming.error : null,
      header: incoming.header && typeof incoming.header === 'object' ? incoming.header : null,
      lines: Array.isArray(incoming.lines) ? incoming.lines : [],
    };
    return this.checks.manager.transaction(async (manager) => {
      const repo = manager.getRepository(BillCheckEntity);
      const check = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!check) throw new NotFoundException('Bill check not found.');
      if (check.extractions.some((item) => item.workerJobId === jobId)) return this.present(check);
      extraction.version = check.extractions.length + 1;
      const wasExtracting = check.status === 'extracting';
      check.extractions = [...check.extractions, extraction];
      if (incoming.status === 'succeeded') {
        const extractedReview = validateBillReview(reviewFromBillExtraction(extraction));
        check.review ??= extractedReview;
        if (wasExtracting) {
          check.status = 'needs_review';
          check.failureReason = null;
        }
        this.addHistory(check, 'extraction_succeeded', null, `Version ${String(extraction.version)}`);
      } else {
        if (wasExtracting) {
          const reason = extraction.error || 'The reading service did not return a result.';
          check.failureReason = check.review ? null : String(reason);
          check.status = check.review ? 'needs_review' : 'failed';
        }
        this.addHistory(check, 'extraction_failed', null, `Version ${String(extraction.version)}`);
      }
      await repo.save(check);
      return this.present(check);
    });
  }

  async verifyWorkerSignature(timestamp: string, signature: string, body: unknown): Promise<boolean> {
    const secret = process.env.BILL_WORKER_SIGNING_SECRET;
    const time = Number(timestamp);
    if (
      !secret ||
      !/^\d{13}$/.test(timestamp) ||
      !/^[a-f\d]{64}$/i.test(signature) ||
      !Number.isFinite(time) ||
      Math.abs(Date.now() - time) > 5 * 60_000
    ) {
      return false;
    }
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${JSON.stringify(body)}`)
      .digest('hex');
    const actualBuffer = Buffer.from(signature, 'hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
  }

  private async find(shopId: string, id: string) {
    const check = await this.checks.findOne({ where: { id, shopId } });
    if (!check) throw new NotFoundException('Bill check not found.');
    return check;
  }

  private validateDocuments(documents: NewBillDocumentModel[]) {
    if (!documents.length || documents.length > 10) throw new BadRequestException('Add between 1 and 10 bill files.');
    const total = new Set<string>();
    for (const doc of documents) {
      if (
        !TYPES.has(doc.contentType) ||
        doc.sizeBytes < 1 ||
        doc.sizeBytes > FILE_LIMIT ||
        !/^[a-f\d]{64}$/i.test(doc.sha256)
      ) {
        throw new BadRequestException(`Invalid bill file: ${doc.fileName}`);
      }
      if (doc.fileName.includes('/') || doc.fileName.includes('\\') || doc.fileName.trim() !== doc.fileName) {
        throw new BadRequestException('File names must not contain paths or surrounding whitespace.');
      }
      total.add(doc.sha256.toLowerCase());
    }
    if (total.size !== documents.length) throw new BadRequestException('The same file was selected more than once.');
  }

  private async uploadGrants(check: BillCheckEntity, ids: string[]) {
    const base = this.workerBase();
    const expiresAt = new Date(Date.now() + GRANT_LIFETIME_SECONDS * 1000);
    return ids.map((documentId) => {
      const doc = check.documents.find((item) => item.id === documentId);
      if (!doc) throw new NotFoundException('Bill document not found.');
      const token = this.signedToken({
        purpose: 'upload',
        grantId: randomUUID(),
        shopId: check.shopId,
        billCheckId: check.id,
        documentId,
        sha256: doc.sha256,
        contentType: doc.contentType,
        sizeBytes: doc.sizeBytes,
        exp: Math.floor(expiresAt.getTime() / 1000),
      });
      return {
        documentId,
        url: `${base}/upload/${encodeURIComponent(documentId)}?grant=${encodeURIComponent(token)}`,
        method: 'PUT' as const,
        headers: { 'Content-Type': String(doc.contentType) },
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  private async verifyStoredObjects(check: BillCheckEntity, documentIds: string[]): Promise<Map<string, number>> {
    const body = {
      shopId: check.shopId,
      billCheckId: check.id,
      documents: documentIds.map((id) => {
        const doc = check.documents.find((item) => item.id === id)!;
        return { documentId: id, sha256: doc.sha256, sizeBytes: doc.sizeBytes, contentType: doc.contentType };
      }),
    };
    const result = await this.callWorker('/internal/verify-uploads', body);
    const documents = Array.isArray(result.documents) ? result.documents.map(asObject) : [];
    const verified = new Set(documents.map((document) => String(document.documentId)));
    if (documentIds.some((id) => !verified.has(id)) || verified.size !== documentIds.length) {
      throw new ConflictException('The file has not been confirmed in private storage.');
    }
    for (const id of documentIds) {
      const source = check.documents.find((document) => document.id === id);
      const found = documents.find((document) => document.documentId === id);
      if (
        source?.contentType === 'application/pdf' &&
        !(typeof found?.pageCount === 'number' && Number.isInteger(found.pageCount) && found.pageCount > 0)
      ) {
        throw new BadGatewayException('Bill Worker did not return the PDF page count.');
      }
    }
    return new Map(
      documents.map((document) => [
        String(document.documentId),
        typeof document.pageCount === 'number' && Number.isInteger(document.pageCount) && document.pageCount > 0
          ? document.pageCount
          : 1,
      ]),
    );
  }

  private async enqueueExtraction(check: BillCheckEntity) {
    const documentIds = check.documents.filter((doc) => doc.status === 'uploaded').map((doc) => String(doc.id));
    if (!documentIds.length) throw new ConflictException('Upload at least one file before reading the bill.');
    await this.callWorker('/internal/extractions', {
      jobId: randomUUID(),
      shopId: check.shopId,
      billCheckId: check.id,
      documentIds,
    });
  }

  private async callWorker(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const base = this.workerBase();
    const timestamp = String(Date.now());
    const serialized = JSON.stringify(body);
    const signature = createHmac('sha256', this.workerSecret()).update(`${timestamp}.${serialized}`).digest('hex');
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-bill-worker-timestamp': timestamp,
          'x-bill-worker-signature': signature,
        },
        body: serialized,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new BadGatewayException(
        `Bill Worker request failed: ${error instanceof Error ? error.message : 'network error'}`,
      );
    }
    const responseText = await response.text();
    let responseBody: unknown;
    try {
      responseBody = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new BadGatewayException('Bill Worker returned an invalid response.');
    }
    if (!response.ok) {
      if (response.status === 503) throw new ServiceUnavailableException('Bill Worker is not ready.');
      throw new BadGatewayException(`Bill Worker rejected the request (${response.status}).`);
    }
    return asObject(responseBody);
  }

  private workerBase(): string {
    const value = process.env.BILL_WORKER_URL?.trim().replace(/\/+$/, '');
    if (!value) throw new ServiceUnavailableException('Bill processing is not configured.');
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new ServiceUnavailableException('Bill Worker URL is invalid.');
    }
    if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException('Bill Worker must use HTTPS in production.');
    }
    return url.toString().replace(/\/$/, '');
  }

  private workerSecret(): string {
    const secret = process.env.BILL_WORKER_SIGNING_SECRET;
    if (!secret || secret.length < 32)
      throw new ServiceUnavailableException('Bill Worker signing is not configured securely.');
    return secret;
  }

  private signedToken(payload: Record<string, unknown>): string {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.workerSecret()).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
  }

  private addHistory(
    check: BillCheckEntity,
    action: HistoryAction,
    actorName: string | null,
    note: string | null = null,
    changes: { path: string; from: unknown; to: unknown }[] = [],
  ) {
    check.history = [
      ...check.history,
      { id: randomUUID(), at: new Date().toISOString(), actorName, action, changes, note },
    ];
  }

  private diff(before: unknown, after: unknown, path = ''): { path: string; from: unknown; to: unknown }[] {
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    if (before && after && typeof before === 'object' && typeof after === 'object') {
      const left = before as Record<string, unknown>;
      const right = after as Record<string, unknown>;
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      return [...keys].flatMap((key) =>
        this.diff(
          left[key],
          right[key],
          Array.isArray(before) || Array.isArray(after) ? `${path}[${key}]` : path ? `${path}.${key}` : key,
        ),
      );
    }
    return [{ path, from: before ?? null, to: after ?? null }];
  }

  private listItem(check: BillCheckEntity) {
    const review = asObject(check.review);
    const billed = asObject(review.billed);
    const summary = summarizeBillDiscrepancies(billDiscrepancies(check.review));
    return {
      id: check.id,
      vendorId: check.vendorId,
      vendorName: check.vendorName,
      purchaseId: check.purchaseId,
      purchaseNumber: check.purchaseNumber,
      status: check.status,
      billNumber: billed.billNumber ?? null,
      billDate: billed.billDate ?? null,
      billedTotal: billed.total ?? null,
      documentCount: check.documents.length,
      discrepancyCount: summary.count,
      overbilled: summary.overbilled,
      underbilled: summary.underbilled,
      net: summary.net,
      createdAt: check.createdAt,
      verifiedAt: check.verifiedAt,
    };
  }

  private present(check: BillCheckEntity) {
    const discrepancies = billDiscrepancies(check.review);
    return {
      id: check.id,
      vendorId: check.vendorId,
      vendorName: check.vendorName,
      purchaseId: check.purchaseId,
      purchaseNumber: check.purchaseNumber,
      status: check.status,
      failureReason: check.failureReason,
      revision: check.revision,
      documents: check.documents,
      extractions: check.extractions.map(({ workerJobId: _workerJobId, ...extraction }) => extraction),
      review: check.review,
      discrepancies,
      summary: summarizeBillDiscrepancies(discrepancies),
      createdByName: check.createdByName,
      verifiedByName: check.verifiedByName,
      verifiedAt: check.verifiedAt,
      createdAt: check.createdAt,
      updatedAt: check.updatedAt,
    };
  }
}
