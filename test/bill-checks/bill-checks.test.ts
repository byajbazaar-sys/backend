import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  billDiscrepancies,
  summarizeBillDiscrepancies,
  validateBillReview,
  verifyBillReview,
} from '../../src/application/features/bill-checks/bill-check-calculation';
import { accessRuleFor } from '../../src/application/features/shops/domain/shop-permissions';

const review = () => ({
  extractionId: null,
  billed: {
    billNumber: 'B-1',
    billDate: '2026-11-28',
    discount: null,
    tax: null,
    otherCharges: null,
    total: 900,
    paid: null,
    balance: null,
  },
  accepted: { discount: null, tax: null, otherCharges: null },
  lines: [
    {
      id: 'line-1',
      extractedKey: null,
      billed: {
        description: 'Ring',
        pieces: 1,
        grossWeightGrams: 10,
        netWeightGrams: 9,
        purity: '22K',
        rate: 100,
        rateBasis: 'gram',
        labour: 0,
        labourBasis: 'total',
        amount: 900,
      },
      measured: { pieces: 1, grossWeightGrams: 9, netWeightGrams: 8.5 },
      accepted: { rate: null, labour: null, amount: 800 },
      issues: [],
      note: null,
    },
  ],
  issues: [],
  note: null,
});

describe('bill-check discrepancy rules', () => {
  it('calculates server-side overbilling and measured-weight variance', () => {
    const differences = billDiscrepancies(review());
    const summary = summarizeBillDiscrepancies(differences);
    assert.equal(summary.overbilled, 100);
    assert.equal(summary.net, 100);
    assert.equal(summary.weightVarianceGrams, 0.5);
    assert.equal(differences.find((item) => item.type === 'weight')?.amount, 100);
  });

  it('blocks verification until at least one valid line is present', () => {
    const candidate = review();
    candidate.lines[0]!.billed.description = '  ';
    assert.deepEqual(verifyBillReview(candidate).blockers, ['Line 1 needs a description.']);
  });

  it('rejects malformed review values rather than trusting client-supplied calculations', () => {
    const candidate = review();
    candidate.lines[0]!.billed.rateBasis = 'ounce';
    assert.throws(() => validateBillReview(candidate), /invalid rate basis/);
  });

  it('rejects impossible bill dates as a validation error', () => {
    const candidate = review();
    candidate.billed.billDate = '2026-02-31';
    assert.throws(() => validateBillReview(candidate), /billDate must use YYYY-MM-DD/);
  });
});

describe('bill-check permissions', () => {
  it('uses inventory view for reads and inventory edit for writes', () => {
    assert.deepEqual(accessRuleFor('bill-checks', 'GET'), { kind: 'module', module: 'inventory', need: 'view' });
    assert.deepEqual(accessRuleFor('bill-checks/123/verify', 'POST'), {
      kind: 'module',
      module: 'inventory',
      need: 'edit',
    });
  });
});
