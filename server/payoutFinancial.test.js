import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { calculateWithdrawalDeductions, createWithdrawalPdf, rupeesToPaise } from './payoutFinancial.js';

test('withdrawal deductions are calculated in integer paise', () => {
    const result = calculateWithdrawalDeductions(10000, 2, 0.02);
    assert.equal(result.grossAmountPaise, rupeesToPaise(10000));
    assert.equal(result.tdsAmountPaise, 20000);
    assert.equal(result.platformFeePaise, 200);
    assert.equal(result.netAmountPaise, 979800);
});

test('deduction calculation never produces a negative net amount', () => {
    const result = calculateWithdrawalDeductions(1, 99, 2);
    assert.equal(result.netAmountPaise, 0);
});

test('platform fee is 0.02 percent of each gross amount, rounded to paise', () => {
    assert.equal(calculateWithdrawalDeductions(5000, 0, 0.02).platformFeePaise, 100);
    assert.equal(calculateWithdrawalDeductions(100, 0, 0.02).platformFeePaise, 2);
});

test('withdrawal invoice is generated as a valid PDF', async () => {
    const id = `test-${randomUUID()}`;
    let filePath;
    try {
        filePath = await createWithdrawalPdf({
            request: { id, tds_percent: 2, platform_fee_percent: 0.02 },
            recruiter: { id: 'recruiter-test', full_name: 'Test Recruiter' },
            breakdown: calculateWithdrawalDeductions(10000, 2, 0.02),
            status: 'Approved - Processing',
            invoice: true,
        });
        const pdf = await readFile(filePath);
        assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    } finally {
        if (filePath) await unlink(filePath);
    }
});
