import assert from 'node:assert/strict';
import test from 'node:test';
import { combineConversionEarnings } from './earningsDisplay.js';

function installment(id, amount, status, vestingDays) {
    return {
        id,
        lead_id: 'candidate-1',
        lead_name: 'Candidate One',
        incentive_type: 'regular',
        amount,
        available_amount: status === 'eligible' ? amount : 0,
        reserved_amount: 0,
        withdrawn_amount: status === 'paid' ? amount : 0,
        status,
        notes: `Regular team lead conversion — installment ${vestingDays === 30 ? 1 : 2}/2; eligible ${vestingDays} days after the candidate joins`,
        created_at: `2026-12-${vestingDays === 30 ? '01' : '02'} 00:00:00`,
    };
}

test('combines conversion installments into one entry and keeps combined availability', () => {
    const result = combineConversionEarnings([
        installment('first', 350, 'eligible', 30),
        installment('second', 350, 'pending', 60),
    ]);

    assert.equal(result.length, 1);
    assert.equal(result[0].amount, 700);
    assert.equal(result[0].available_amount, 350);
    assert.equal(result[0].status, 'partially eligible');
    assert.equal(result[0].notes, 'Regular team lead conversion');
});

test('does not combine different candidates or login rewards', () => {
    const first = installment('first', 350, 'pending', 30);
    const otherCandidate = { ...installment('other', 350, 'pending', 60), lead_id: 'candidate-2' };
    const loginReward = { ...first, id: 'login', lead_id: '', incentive_type: 'login_bonus' };

    assert.equal(combineConversionEarnings([first, otherCandidate, loginReward]).length, 3);
});
