import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUpdatedTime } from '../public/js/indicators.js';

test('today and yesterday use local calendar days and 24-hour time', () => {
    const now = new Date(2026, 11, 27, 12);
    assert.equal(formatUpdatedTime(new Date(2026, 11, 27, 0, 5, 59), now), 'Updated today at 00:05');
    assert.equal(formatUpdatedTime(new Date(2026, 11, 26, 23, 40), now), 'Updated yesterday at 23:40');
});

test('older notes include an unambiguous date and time', () => {
    assert.equal(formatUpdatedTime(new Date(2026, 11, 25, 16, 40), new Date(2026, 11, 27)), 'Updated 25 Dec 2026 at 16:40');
});

test('yesterday crosses month and year boundaries', () => {
    assert.equal(formatUpdatedTime('2025-12-31 16:40:13', new Date(2026, 0, 1, 0, 1)), 'Updated yesterday at 16:40');
});

test('relative labels roll over when the same note stays open', () => {
    const updated = new Date(2026, 11, 27, 16, 40);
    assert.equal(formatUpdatedTime(updated, new Date(2026, 11, 27, 23, 59)), 'Updated today at 16:40');
    assert.equal(formatUpdatedTime(updated, new Date(2026, 11, 28, 0, 0)), 'Updated yesterday at 16:40');
    assert.equal(formatUpdatedTime(updated, new Date(2026, 11, 29, 0, 0)), 'Updated 27 Dec 2026 at 16:40');
});

test('calendar comparison works across daylight-saving boundaries', () => {
    assert.equal(formatUpdatedTime(new Date(2026, 2, 29, 0, 5), new Date(2026, 2, 30, 0, 1)), 'Updated yesterday at 00:05');
});

test('missing and invalid timestamps produce no misleading date', () => {
    for (const value of [null, undefined, '', 'not-a-date', new Date(NaN)]) assert.equal(formatUpdatedTime(value), '');
});
