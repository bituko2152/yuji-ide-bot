const test = require('node:test');
const assert = require('node:assert');
const { stewardActivity, staleData } = require('../services/stewards/activity');

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const report = (id, daysAgo, votes, extra = {}) => ({ id, createdAt: NOW - daysAgo * DAY, season: 11, status: 'published', votes, culpritId: 'c', reporterId: 'r', ...extra });

const reports = {
    seed1: { id: 'seed1', season: 11, status: 'published', votes: {} }, // points from before the bot
    1: report(1, 40, { a: 'A' }),                       // outside 30 days
    2: report(2, 20, { a: 'A', b: 'B' }),
    3: report(3, 10, { a: 'A' }),
    4: report(4, 5, { b: 'G' }, { culpritId: 'a' }),    // a is involved: not counted for a
    5: report(5, 2, { a: 'A', b: 'A' }, { status: 'voting' }), // still voted: not counted
    6: report(6, 1, {}, { appeal: { at: NOW - DAY, status: 'rejected', by: 'x', votes: { b: 'A' } } })
};

test('share of closed votes in the period, least active first', () => {
    const rows = stewardActivity(reports, ['a', 'b', 'z'], { days: 30, now: NOW });
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));
    // a: reports 2, 3, 6 and the appeal of 6 (4 left out) -> voted 2 of 4
    assert.deepStrictEqual([byId.a.voted, byId.a.total, byId.a.pct], [2, 4, 50]);
    // b: first vote in report 2 -> 2, 3, 4, 6, appeal 6 -> voted 3 of 5
    assert.deepStrictEqual([byId.b.voted, byId.b.total, byId.b.pct], [3, 5, 60]);
    // z never voted: every vote counts
    assert.deepStrictEqual([byId.z.voted, byId.z.total, byId.z.pct], [0, 5, 0]);
    assert.strictEqual(byId.z.since, null);
    assert.deepStrictEqual(rows.map(r => r.id), ['z', 'a', 'b']);
});

test('a steward is counted from their first vote, and it shows', () => {
    const rows = stewardActivity(reports, ['b'], { days: 90, now: NOW });
    assert.strictEqual(rows[0].since, NOW - 20 * DAY);
    assert.strictEqual(rows[0].total, 5);
    assert.strictEqual(stewardActivity(reports, ['a'], { days: 90, now: NOW })[0].since, null);
});

test('"this season" takes the votes of that season\'s reports', () => {
    const mixed = { ...reports, 7: report(7, 3, {}, { season: 10 }) };
    const rows = stewardActivity(mixed, ['z'], { season: 10 });
    assert.deepStrictEqual([rows[0].voted, rows[0].total], [0, 1]);
});

test('only reports of two seasons ago and older are deleted, never one still voted', () => {
    const all = {
        reports: { 1: { season: 9, status: 'published' }, 2: { season: 10, status: 'published' }, 3: { season: 8, status: 'voting' }, 4: { season: 8, status: 'published', appeal: { status: 'voting' } }, 5: { season: 11, status: 'closed' } },
        appeals: { 8: {}, 9: {}, 10: {}, 11: {} }
    };
    assert.deepStrictEqual(staleData(all, 11), { reports: ['1'], appeals: ['8', '9'] });
});
