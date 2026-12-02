import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

type JsonRecord = Record<string, unknown>;
type DiffType = 'weight' | 'quantity' | 'rate' | 'labour' | 'tax' | 'arithmetic' | 'other';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is JsonRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const record = (value: unknown): JsonRecord => (isRecord(value) ? value : {});
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000;
const rs = (value: number) => `₹${round2(value).toLocaleString('en-IN')}`;

export interface BillDiscrepancy {
  lineId: string | null;
  type: DiffType;
  amount: number | null;
  measure: { value: number; unit: 'g' | 'pcs' } | null;
  source: 'calculated' | 'manual';
  label: string;
}

export interface BillDiscrepancySummary {
  count: number;
  byType: Partial<Record<DiffType, number>>;
  overbilled: number;
  underbilled: number;
  net: number;
  weightVarianceGrams: number;
  pieceVariance: number;
}

export function validateBillReview(value: unknown): JsonRecord {
  if (!isRecord(value) || !isRecord(value.billed) || !isRecord(value.accepted)) {
    throw new BadRequestException('Review must include billed and accepted values.');
  }
  if (!Array.isArray(value.lines) || !Array.isArray(value.issues)) {
    throw new BadRequestException('Review lines and issues must be arrays.');
  }
  const nullableNumber = (owner: JsonRecord, key: string, context: string) => {
    if (owner[key] !== null && num(owner[key]) === null) {
      throw new BadRequestException(`${context}.${key} must be a finite number or null.`);
    }
  };
  for (const key of ['discount', 'tax', 'otherCharges', 'total', 'paid', 'balance'])
    nullableNumber(value.billed, key, 'billed');
  for (const key of ['discount', 'tax', 'otherCharges']) nullableNumber(value.accepted, key, 'accepted');
  for (const key of ['billNumber', 'billDate']) {
    if (value.billed[key] !== null && typeof value.billed[key] !== 'string') {
      throw new BadRequestException(`billed.${key} must be a string or null.`);
    }
  }
  const billDate = value.billed.billDate;
  if (typeof billDate === 'string') {
    const parsedDate = Date.parse(`${billDate}T00:00:00.000Z`);
    if (
      !DATE.test(billDate) ||
      !Number.isFinite(parsedDate) ||
      new Date(parsedDate).toISOString().slice(0, 10) !== billDate
    ) {
      throw new BadRequestException('billed.billDate must use YYYY-MM-DD.');
    }
  }
  if (value.extractionId !== null && typeof value.extractionId !== 'string') {
    throw new BadRequestException('Review extractionId must be a string or null.');
  }
  if (value.note !== null && typeof value.note !== 'string')
    throw new BadRequestException('Review note must be a string or null.');
  for (const [index, rawLine] of value.lines.entries()) {
    if (!isRecord(rawLine) || !isRecord(rawLine.billed) || !isRecord(rawLine.measured) || !isRecord(rawLine.accepted)) {
      throw new BadRequestException(`Review line ${index + 1} is invalid.`);
    }
    if (typeof rawLine.id !== 'string' || !rawLine.id.trim())
      throw new BadRequestException(`Review line ${index + 1} needs an id.`);
    if (typeof rawLine.billed.description !== 'string')
      throw new BadRequestException(`Review line ${index + 1} needs a description.`);
    if (!['gram', 'piece'].includes(String(rawLine.billed.rateBasis))) {
      throw new BadRequestException(`Review line ${index + 1} has an invalid rate basis.`);
    }
    if (!['gram', 'piece', 'total'].includes(String(rawLine.billed.labourBasis))) {
      throw new BadRequestException(`Review line ${index + 1} has an invalid labour basis.`);
    }
    for (const key of ['pieces', 'grossWeightGrams', 'netWeightGrams', 'rate', 'labour', 'amount']) {
      nullableNumber(rawLine.billed, key, `lines[${index}].billed`);
    }
    if (rawLine.billed.purity !== null && typeof rawLine.billed.purity !== 'string') {
      throw new BadRequestException(`Review line ${index + 1} purity must be a string or null.`);
    }
    for (const key of ['pieces', 'grossWeightGrams', 'netWeightGrams'])
      nullableNumber(rawLine.measured, key, `lines[${index}].measured`);
    for (const key of ['rate', 'labour', 'amount']) nullableNumber(rawLine.accepted, key, `lines[${index}].accepted`);
    if (rawLine.note !== null && typeof rawLine.note !== 'string')
      throw new BadRequestException(`Review line ${index + 1} note must be a string or null.`);
    if (!Array.isArray(rawLine.issues))
      throw new BadRequestException(`Review line ${index + 1} issues must be an array.`);
    for (const issue of rawLine.issues) validateIssue(issue);
  }
  for (const issue of value.issues) validateIssue(issue);
  const json = JSON.stringify(value);
  if (json.length > 1_000_000) throw new BadRequestException('Review is too large.');
  return value;
}

function validateIssue(value: unknown): void {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.type !== 'string' ||
    typeof value.note !== 'string'
  ) {
    throw new BadRequestException('Review contains an invalid manual difference.');
  }
  if (!['weight', 'quantity', 'rate', 'labour', 'tax', 'arithmetic', 'other'].includes(value.type)) {
    throw new BadRequestException('Review contains an invalid difference type.');
  }
  if (value.amount !== null && num(value.amount) === null) {
    throw new BadRequestException('Manual difference amount must be a finite number or null.');
  }
}

function lineDiscrepancies(lineValue: unknown): BillDiscrepancy[] {
  const line = record(lineValue);
  const billed = record(line.billed);
  const measured = record(line.measured);
  const accepted = record(line.accepted);
  const id = typeof line.id === 'string' ? line.id : null;
  const billedPieces = num(billed.pieces);
  const billedNet = num(billed.netWeightGrams);
  const billedGross = num(billed.grossWeightGrams);
  const billedAmount = num(billed.amount);
  const acceptedAmount = num(accepted.amount);
  const acceptedRate = num(accepted.rate);
  const billedRate = num(billed.rate);
  const out: BillDiscrepancy[] = [];
  const add = (type: DiffType, amount: number, label: string) =>
    out.push({ lineId: id, type, amount: round2(amount), measure: null, source: 'calculated', label });
  const basis = billed.rateBasis === 'piece' ? 'piece' : 'gram';
  const qty = basis === 'gram' ? billedNet : billedPieces;
  const labourBasis = billed.labourBasis === 'total' || billed.labourBasis === 'piece' ? billed.labourBasis : 'gram';
  const labourTotal = (raw: number | null) => {
    if (raw === null) return 0;
    if (labourBasis === 'total') return raw;
    const count = labourBasis === 'gram' ? billedNet : billedPieces;
    return count === null ? null : raw * count;
  };
  const arithmeticLabour = num(billed.labour) === null ? 0 : labourTotal(num(billed.labour));
  if (billedAmount !== null && billedRate !== null && qty !== null && arithmeticLabour !== null) {
    const expected = round2(qty * billedRate + arithmeticLabour);
    if (Math.abs(billedAmount - expected) >= 1)
      add(
        'arithmetic',
        billedAmount - expected,
        `Line amount ${rs(billedAmount)}, but its values make ${rs(expected)}`,
      );
  }
  if (
    acceptedRate !== null &&
    billedRate !== null &&
    qty !== null &&
    Math.abs((billedRate - acceptedRate) * qty) >= 0.01
  ) {
    add(
      'rate',
      (billedRate - acceptedRate) * qty,
      `Rate ${rs(billedRate)}/${basis === 'gram' ? 'g' : 'pc'} billed, ${rs(acceptedRate)}/${basis === 'gram' ? 'g' : 'pc'} accepted`,
    );
  }
  const acceptedLabour = labourTotal(num(accepted.labour));
  const billedLabour = labourTotal(num(billed.labour));
  if (
    num(accepted.labour) !== null &&
    acceptedLabour !== null &&
    billedLabour !== null &&
    Math.abs(billedLabour - acceptedLabour) >= 0.01
  ) {
    add('labour', billedLabour - acceptedLabour, `Labour ${rs(billedLabour)} billed, ${rs(acceptedLabour)} accepted`);
  }
  let weightIndex = -1;
  let quantityIndex = -1;
  const measuredNet = num(measured.netWeightGrams);
  const measuredGross = num(measured.grossWeightGrams);
  const measuredPieces = num(measured.pieces);
  const weightPair =
    measuredNet !== null && billedNet !== null
      ? ([billedNet, measuredNet, 'Net weight'] as const)
      : measuredGross !== null && billedGross !== null
        ? ([billedGross, measuredGross, 'Gross weight'] as const)
        : null;
  if (weightPair && Math.abs(weightPair[0] - weightPair[1]) >= 0.001) {
    weightIndex = out.length;
    out.push({
      lineId: id,
      type: 'weight',
      amount: null,
      measure: { value: round3(weightPair[0] - weightPair[1]), unit: 'g' },
      source: 'calculated',
      label: `${weightPair[2]} ${round3(weightPair[0])} g billed, ${round3(weightPair[1])} weighed`,
    });
  }
  if (measuredPieces !== null && billedPieces !== null && measuredPieces !== billedPieces) {
    quantityIndex = out.length;
    out.push({
      lineId: id,
      type: 'quantity',
      amount: null,
      measure: { value: billedPieces - measuredPieces, unit: 'pcs' },
      source: 'calculated',
      label: `${billedPieces} pcs billed, ${measuredPieces} counted`,
    });
  }
  if (acceptedAmount !== null && billedAmount !== null) {
    const explained = out.reduce((sum, diff) => sum + (diff.amount ?? 0), 0);
    const rest = round2(billedAmount - acceptedAmount - explained);
    if (Math.abs(rest) >= 0.01) {
      const attach = weightIndex >= 0 ? weightIndex : quantityIndex;
      if (attach >= 0) out[attach]!.amount = rest;
      else add('other', rest, `Line amount ${rs(billedAmount)} billed, ${rs(acceptedAmount)} accepted`);
    }
  }
  for (const issue of Array.isArray(line.issues) ? line.issues : []) out.push(manualIssue(issue, id));
  return out;
}

function manualIssue(value: unknown, lineId: string | null): BillDiscrepancy {
  const issue = record(value);
  const amount = num(issue.amount);
  const type = (
    ['weight', 'quantity', 'rate', 'labour', 'tax', 'arithmetic', 'other'].includes(String(issue.type))
      ? issue.type
      : 'other'
  ) as DiffType;
  return {
    lineId,
    type,
    amount: amount !== null && Math.abs(amount) >= 0.01 ? round2(amount) : null,
    measure: null,
    source: 'manual',
    label: text(issue.note).trim() || type,
  };
}

export function billDiscrepancies(reviewValue: unknown): BillDiscrepancy[] {
  if (!isRecord(reviewValue)) return [];
  const review = reviewValue;
  const out = (Array.isArray(review.lines) ? review.lines : []).flatMap(lineDiscrepancies);
  const billed = record(review.billed);
  const accepted = record(review.accepted);
  const add = (type: DiffType, amount: number, label: string) => {
    if (Math.abs(amount) >= 0.01)
      out.push({ lineId: null, type, amount: round2(amount), measure: null, source: 'calculated', label });
  };
  const total = num(billed.total);
  const billedLines = (Array.isArray(review.lines) ? review.lines : []).map((line) =>
    num(record(record(line).billed).amount),
  );
  if (total !== null && billedLines.length && billedLines.every((v) => v !== null)) {
    const expected = round2(
      (billedLines as number[]).reduce((sum, item) => sum + item, 0) -
        (num(billed.discount) ?? 0) +
        (num(billed.tax) ?? 0) +
        (num(billed.otherCharges) ?? 0),
    );
    if (Math.abs(total - expected) >= 1)
      add('arithmetic', total - expected, `Bill total ${rs(total)}, but lines and charges make ${rs(expected)}`);
  }
  const acceptedTax = num(accepted.tax);
  if (acceptedTax !== null)
    add(
      'tax',
      (num(billed.tax) ?? 0) - acceptedTax,
      `Tax ${rs(num(billed.tax) ?? 0)} billed, ${rs(acceptedTax)} accepted`,
    );
  const acceptedDiscount = num(accepted.discount);
  if (acceptedDiscount !== null)
    add(
      'other',
      acceptedDiscount - (num(billed.discount) ?? 0),
      `Discount ${rs(num(billed.discount) ?? 0)} given, ${rs(acceptedDiscount)} agreed`,
    );
  const acceptedCharges = num(accepted.otherCharges);
  if (acceptedCharges !== null)
    add(
      'other',
      (num(billed.otherCharges) ?? 0) - acceptedCharges,
      `Other charges ${rs(num(billed.otherCharges) ?? 0)} billed, ${rs(acceptedCharges)} accepted`,
    );
  for (const issue of Array.isArray(review.issues) ? review.issues : []) out.push(manualIssue(issue, null));
  return out;
}

export function summarizeBillDiscrepancies(items: BillDiscrepancy[]): BillDiscrepancySummary {
  const summary: BillDiscrepancySummary = {
    count: items.length,
    byType: {},
    overbilled: 0,
    underbilled: 0,
    net: 0,
    weightVarianceGrams: 0,
    pieceVariance: 0,
  };
  for (const item of items) {
    summary.byType[item.type] = (summary.byType[item.type] ?? 0) + 1;
    if (item.amount !== null) {
      if (item.amount > 0) summary.overbilled += item.amount;
      else summary.underbilled -= item.amount;
      summary.net += item.amount;
    }
    if (item.measure?.unit === 'g') summary.weightVarianceGrams += item.measure.value;
    if (item.measure?.unit === 'pcs') summary.pieceVariance += item.measure.value;
  }
  summary.overbilled = round2(summary.overbilled);
  summary.underbilled = round2(summary.underbilled);
  summary.net = round2(summary.net);
  summary.weightVarianceGrams = round3(summary.weightVarianceGrams);
  return summary;
}

export function verifyBillReview(reviewValue: unknown): { blockers: string[]; warnings: string[] } {
  const review = record(reviewValue);
  const lines = Array.isArray(review.lines) ? review.lines : [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!lines.length) blockers.push('Add at least one line from the bill.');
  lines.forEach((value, index) => {
    const line = record(value);
    const billed = record(line.billed);
    if (!text(billed.description).trim()) blockers.push(`Line ${index + 1} needs a description.`);
    if ((Array.isArray(line.issues) ? line.issues : []).some((issue) => !text(record(issue).note).trim())) {
      blockers.push(`Line ${index + 1}: every difference you add needs a reason.`);
    }
  });
  if ((Array.isArray(review.issues) ? review.issues : []).some((issue) => !text(record(issue).note).trim())) {
    blockers.push('Every bill-level difference you add needs a reason.');
  }
  const unmeasured = lines.filter((value) => {
    const measured = record(record(value).measured);
    return (
      num(measured.netWeightGrams) === null && num(measured.grossWeightGrams) === null && num(measured.pieces) === null
    );
  }).length;
  if (unmeasured)
    warnings.push(`${unmeasured} line${unmeasured === 1 ? ' has' : 's have'} no weight or count entered.`);
  const billed = record(review.billed);
  if (!text(billed.billNumber).trim()) warnings.push('No bill number.');
  if (num(billed.total) === null) warnings.push('No bill total, so the bill’s own maths can’t be checked.');
  return { blockers, warnings };
}

export function emptyBillReview(extractionId: string | null = null): JsonRecord {
  return {
    extractionId,
    billed: {
      billNumber: null,
      billDate: null,
      discount: null,
      tax: null,
      otherCharges: null,
      total: null,
      paid: null,
      balance: null,
    },
    accepted: { discount: null, tax: null, otherCharges: null },
    lines: [],
    issues: [],
    note: null,
  };
}

export function reviewFromBillExtraction(extraction: JsonRecord): JsonRecord {
  const review = emptyBillReview(typeof extraction.id === 'string' ? extraction.id : null);
  const header = record(extraction.header);
  const value = (key: string) => record(header[key]).value ?? null;
  review.billed = {
    billNumber: value('billNumber'),
    billDate: value('billDate'),
    discount: value('discount'),
    tax: value('tax'),
    otherCharges: value('otherCharges'),
    total: value('total'),
    paid: value('paid'),
    balance: value('balance'),
  };
  review.lines = (Array.isArray(extraction.lines) ? extraction.lines : []).map((entry) => {
    const line = record(entry);
    const field = (key: string) => record(line[key]).value ?? null;
    const net = field('netWeightGrams');
    return {
      id: randomUUID(),
      extractedKey: typeof line.key === 'string' ? line.key : null,
      billed: {
        description: field('description') ?? '',
        pieces: field('pieces'),
        grossWeightGrams: field('grossWeightGrams'),
        netWeightGrams: net,
        purity: field('purity'),
        rate: field('rate'),
        rateBasis: field('rateBasis') ?? (num(net) !== null ? 'gram' : 'piece'),
        labour: field('labour'),
        labourBasis: field('labourBasis') ?? (num(net) !== null ? 'gram' : 'total'),
        amount: field('amount'),
      },
      measured: { pieces: null, grossWeightGrams: null, netWeightGrams: null },
      accepted: { rate: null, labour: null, amount: null },
      issues: [],
      note: null,
    };
  });
  return review;
}
