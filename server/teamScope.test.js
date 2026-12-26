import assert from 'node:assert/strict';
import test from 'node:test';
import { isJobAssignableToLeadTeam, isJobOpeningInLeadScope } from './teamScope.js';
test('allows jobs belonging to any active team owned by the lead', () => {
    const teams = [
        { id: 'team-a', client_id: 'client-a', job_opening_id: null, is_active: 1 },
        { id: 'team-b', client_id: 'client-b', job_opening_id: null, is_active: true },
    ];
    assert.equal(isJobOpeningInLeadScope({ id: 'job-a', client_id: 'client-a' }, teams), true);
    assert.equal(isJobOpeningInLeadScope({ id: 'job-b', client_id: 'client-b' }, teams), true);
});
test('rejects jobs outside active lead teams but allows a team-pinned job', () => {
    const teams = [
        { id: 'team-a', client_id: 'client-a', job_opening_id: 'job-pinned', is_active: 1 },
        { id: 'team-inactive', client_id: 'client-inactive', job_opening_id: null, is_active: 0 },
    ];
    assert.equal(isJobOpeningInLeadScope({ id: 'job-foreign', client_id: 'client-foreign' }, teams), false);
    assert.equal(isJobOpeningInLeadScope({ id: 'job-inactive', client_id: 'client-inactive' }, teams), false);
    assert.equal(isJobOpeningInLeadScope({ id: 'job-pinned', client_id: 'client-foreign' }, teams), true);
});
test('only allows a shared client JD to assign recruiters to an active team for that client', () => {
    const job = { id: 'job-shared', client_id: 'paytm' };
    const north = { id: 'north', client_id: 'paytm', job_opening_id: null, is_active: 1 };
    const south = { id: 'south', client_id: 'paytm', job_opening_id: null, is_active: true };
    const otherClient = { id: 'other', client_id: 'hdfc', job_opening_id: null, is_active: 1 };
    assert.equal(isJobAssignableToLeadTeam(job, north), true);
    assert.equal(isJobAssignableToLeadTeam(job, south), true);
    assert.equal(isJobAssignableToLeadTeam(job, otherClient), false);
});
