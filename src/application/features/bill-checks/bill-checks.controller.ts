import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Identity, IIdentity, RolesGuard, UserAuthGuard } from '@shared-libs';

import {
  BillCheckDocumentsModel,
  BillCheckDocumentIdsModel,
  BillCheckReportQueryModel,
  BillCheckReviewModel,
  CreateBillCheckModel,
  DuplicateBillChecksModel,
  ListBillChecksModel,
  ReopenBillCheckModel,
  RestartBillReviewModel,
  UpdateBillCheckDetailsModel,
} from './models/bill-check-requests.model';
import { BillChecksService } from './bill-checks.service';

const actorName = (identity: IIdentity): string | null => identity.email ?? null;
const actorId = (identity: IIdentity): string => identity.actorUserId ?? identity.userId;

@ApiTags('bill checks')
@ApiBearerAuth('user')
@UseGuards(ThrottlerGuard, UserAuthGuard, RolesGuard)
@Controller('bill-checks')
export class BillChecksController {
  constructor(private readonly billChecks: BillChecksService) {}

  @Get()
  list(@Query() query: ListBillChecksModel, @Identity() identity: IIdentity) {
    return this.billChecks.list(identity.userId, query);
  }

  @Get('report')
  @ApiOperation({ summary: 'Verified bill discrepancy report and pending work counts' })
  report(@Query() query: BillCheckReportQueryModel, @Identity() identity: IIdentity) {
    return this.billChecks.report(identity.userId, query);
  }

  @Post('duplicates')
  @HttpCode(HttpStatus.OK)
  duplicates(@Body() body: DuplicateBillChecksModel, @Identity() identity: IIdentity) {
    return this.billChecks.duplicates(identity.userId, body.sha256);
  }

  @Post()
  @ApiOperation({ summary: 'Create a vendor bill check and request private file upload grants' })
  create(@Body() body: CreateBillCheckModel, @Identity() identity: IIdentity) {
    return this.billChecks.create(identity.userId, actorId(identity), actorName(identity), body);
  }

  @Post(':id/documents/upload-urls')
  @HttpCode(HttpStatus.OK)
  uploadUrls(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BillCheckDocumentIdsModel,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.uploadGrantsFor(identity.userId, id, body);
  }

  @Post(':id/documents/complete')
  @HttpCode(HttpStatus.OK)
  completeUploads(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BillCheckDocumentsModel,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.completeUploads(identity.userId, id, actorName(identity), body);
  }

  @Get(':id/history')
  history(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity) {
    return this.billChecks.historyFor(identity.userId, id);
  }

  @Get(':id/documents/:documentId/url')
  documentUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Query('page') page: string | undefined,
    @Query('original') original: string | undefined,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.documentUrl(identity.userId, id, documentId, page, original);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity) {
    return this.billChecks.get(identity.userId, id);
  }

  @Patch(':id')
  updateDetails(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateBillCheckDetailsModel,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.updateDetails(identity.userId, id, actorName(identity), body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity): Promise<void> {
    await this.billChecks.delete(identity.userId, id);
  }

  @Post(':id/extract')
  @HttpCode(HttpStatus.OK)
  extract(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity) {
    return this.billChecks.extract(identity.userId, id, actorName(identity));
  }

  @Post(':id/manual')
  @HttpCode(HttpStatus.OK)
  manual(@Param('id', ParseUUIDPipe) id: string, @Identity() identity: IIdentity) {
    return this.billChecks.manual(identity.userId, id, actorName(identity));
  }

  @Post(':id/review/restart')
  @HttpCode(HttpStatus.OK)
  restart(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RestartBillReviewModel,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.restartReview(identity.userId, id, actorName(identity), body);
  }

  @Put(':id/review')
  @HttpCode(HttpStatus.OK)
  saveReview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BillCheckReviewModel,
    @Identity() identity: IIdentity,
  ) {
    return this.billChecks.saveReview(identity.userId, id, actorName(identity), body, false);
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  verify(@Param('id', ParseUUIDPipe) id: string, @Body() body: BillCheckReviewModel, @Identity() identity: IIdentity) {
    return this.billChecks.saveReview(identity.userId, id, actorName(identity), body, true);
  }

  @Post(':id/reopen')
  @HttpCode(HttpStatus.OK)
  reopen(@Param('id', ParseUUIDPipe) id: string, @Body() body: ReopenBillCheckModel, @Identity() identity: IIdentity) {
    return this.billChecks.reopen(identity.userId, id, actorName(identity), body);
  }
}

/** Worker callbacks use an HMAC rather than a user token; no browser can write OCR results. */
@ApiTags('bill checks internal')
@Controller('internal/bill-checks')
export class BillChecksInternalController {
  constructor(private readonly billChecks: BillChecksService) {}

  @Post(':id/extractions')
  @HttpCode(HttpStatus.OK)
  async receiveExtraction(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Headers('x-bill-worker-timestamp') timestamp: string,
    @Headers('x-bill-worker-signature') signature: string,
  ) {
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      throw new BadRequestException('Worker callback body must be an object.');
    }
    const body = rawBody as { jobId?: string; extraction?: unknown };
    if (!(await this.billChecks.verifyWorkerSignature(timestamp, signature, rawBody))) {
      throw new UnauthorizedException('Invalid Bill Worker signature.');
    }
    if (!body.jobId || !body.extraction)
      throw new BadRequestException('Worker callback requires jobId and extraction.');
    return this.billChecks.receiveExtraction(id, body.jobId, body.extraction);
  }
}
