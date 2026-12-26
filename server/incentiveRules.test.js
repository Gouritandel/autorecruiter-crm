import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDaysBetween, loginStreakWindows, splitAmountIntoHalves } from './incentiveRules.js';

test('conversion vesting uses calendar dates from the actual join date', () => {
    assert.equal(calendarDaysBetween('2026-01-10 15:00:00', new Date('2026-02-09T00:00:00Z')), 30);
    assert.equal(calendarDaysBetween('2026-02-10 15:00:00', new Date('2026-02-09T00:00:00Z')), 0);
});

test('conversion installments split the full award evenly, including odd amounts', () => {
    assert.deepEqual(splitAmountIntoHalves(700), [350, 350]);
    assert.deepEqual(splitAmountIntoHalves(701), [350, 351]);
});

test('login reward windows require a full consecutive streak and only award once per streak', () => {
    const eightDays = Array.from({ length: 8 }, (_, index) => {
        const date = new Date('2026-01-01T00:00:00Z');
        date.setUTCDate(date.getUTCDate() + index);
        return date.toISOString().slice(0, 10);
    });
    assert.deepEqual(loginStreakWindows(eightDays.slice(0, 7), 8), []);
    assert.deepEqual(loginStreakWindows([...eightDays, '2026-01-09'], 8), [
        { startDate: '2026-01-01', endDate: '2026-01-09' },
    ]);
});
