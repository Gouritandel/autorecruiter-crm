import assert from 'node:assert/strict';
import test from 'node:test';
import { jobCodeForId } from './jobCode.js';
test('creates readable job codes from generated UUIDs', () => {
    assert.equal(jobCodeForId('12345678-abcd-efab-cdef-1234567890ab'), 'AR-JOB-12345678ABCDEFAB');
    assert.notEqual(jobCodeForId('12345678-abcd-efab-cdef-1234567890ab'), jobCodeForId('87654321-abcd-efab-cdef-1234567890ab'));
});
