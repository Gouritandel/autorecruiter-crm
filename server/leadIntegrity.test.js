import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidLeadTransition, normalizeLeadPhone } from './leadIntegrity.js';
test('normalizes Indian phone numbers', () => {
    assert.equal(normalizeLeadPhone('+91 98765 43210'), '9876543210');
    assert.equal(normalizeLeadPhone('09876543210'), '9876543210');
    assert.equal(normalizeLeadPhone('9876543210'), '9876543210');
});
test('allows expected recruiter pipeline transitions', () => {
    assert.equal(isValidLeadTransition('New Lead', 'Contacted', 'recruiter'), true);
    assert.equal(isValidLeadTransition('New Lead', 'Interview Scheduled', 'recruiter'), true);
    assert.equal(isValidLeadTransition('Not Reachable', 'Interview Scheduled', 'recruiter'), true);
    assert.equal(isValidLeadTransition('Interested', 'Interview Scheduled', 'recruiter'), true);
    assert.equal(isValidLeadTransition('Interview Scheduled', 'Selected', 'recruiter'), true);
});
test('blocks invalid and terminal-status transitions', () => {
    assert.equal(isValidLeadTransition('New Lead', 'Joined', 'recruiter'), false);
    assert.equal(isValidLeadTransition('Rejected', 'Interested', 'recruiter'), false);
    assert.equal(isValidLeadTransition('Joined', 'Follow-up', 'team_lead'), false);
});
test('allows admins to reopen records', () => {
    assert.equal(isValidLeadTransition('Rejected', 'New Lead', 'admin'), true);
    assert.equal(isValidLeadTransition('Joined', 'Follow-up', 'admin'), true);
});
