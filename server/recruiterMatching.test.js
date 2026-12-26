import assert from 'node:assert/strict';
import test from 'node:test';
import { recruiterMatchesJob } from './recruiterMatching.js';
test('matches recruiters by any required language regardless of city or region', () => {
    const job = { required_languages: ['Marathi', 'Hindi'] };
    assert.equal(recruiterMatchesJob({ languages: ['Hindi'] }, job), true);
    assert.equal(recruiterMatchesJob({ languages: ['English'] }, job), false);
    assert.equal(recruiterMatchesJob({ languages: [] }, job), false);
});
test('matches languages case-insensitively and allows any recruiter when the JD has no language requirement', () => {
    assert.equal(recruiterMatchesJob({ languages: ['hInDi'] }, { required_languages: ['Hindi'] }), true);
    assert.equal(recruiterMatchesJob({ languages: ['English'] }, { required_languages: [] }), true);
});
