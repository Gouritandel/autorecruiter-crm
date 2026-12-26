import assert from 'node:assert/strict';
import test from 'node:test';
import { candidateMeetsMinimumForPool, educationMeetsMinimum, educationRank, filterCandidatesForJob } from './leadMatching.js';
test('orders common qualifications for minimum-education matching', () => {
    assert.equal(educationRank('10th Pass'), 1);
    assert.equal(educationRank('12th Pass'), 2);
    assert.equal(educationRank('Diploma'), 3);
    assert.equal(educationRank('Graduate'), 4);
});
test('a 12th-minimum JD accepts 12th and higher, but not lower or unknown education', () => {
    assert.equal(educationMeetsMinimum('12th Pass', '12th Pass'), true);
    assert.equal(educationMeetsMinimum('Diploma', '12th Pass'), true);
    assert.equal(educationMeetsMinimum('B.Com', '12th Pass'), true);
    assert.equal(educationMeetsMinimum('10th Pass', '12th Pass'), false);
    assert.equal(educationMeetsMinimum('', '12th Pass'), false);
});
test('higher minimums exclude lower qualifications and Any accepts all', () => {
    assert.equal(educationMeetsMinimum('Diploma', 'Graduate'), false);
    assert.equal(educationMeetsMinimum('B.Sc', 'Graduate'), true);
    assert.equal(educationMeetsMinimum('Unknown certificate', 'Graduate'), false);
    assert.equal(educationMeetsMinimum('', 'Any'), true);
});
test('job-scoped AI leads can omit education; supplied education still respects the JD minimum', () => {
    assert.equal(candidateMeetsMinimumForPool('', 'Graduate', true), true);
    assert.equal(candidateMeetsMinimumForPool('', 'Graduate', false), false);
    assert.equal(candidateMeetsMinimumForPool('10th Pass', 'Graduate', true), false);
    assert.equal(candidateMeetsMinimumForPool('Graduate', 'Graduate', true), true);
});
test('job-scoped pool leads exclude leads for other jobs and leads without a job mapping', () => {
    const candidates = [
        { id: 'matching', job_opening_id: 'job-a' },
        { id: 'other-job', job_opening_id: 'job-b' },
        { id: 'legacy-unscoped', job_opening_id: null },
    ];
    assert.deepEqual(filterCandidatesForJob(candidates, 'job-a').map((candidate) => candidate.id), ['matching']);
});
