const test = require('node:test');
const assert = require('node:assert/strict');
const { hasDivisions, hasQ2, hasTyreRule, PC_LEAGUES } = require('../services/core/leagues');
const { getWindow } = require('../services/starters/starterCalendar');
const { currentSeason, onlyRenamed } = require('../services/lineups/lineupService');

const config = {
    leagues: {
        UL: { q2: true, tyre_rule: true, calendar: { format: '10' } },
        EL: { q2: null, tyre_rule: null, calendar: { format: '5', closes: null } },
        AL: { calendar: { format: 'AB' } }
    },
    starters: { first_race_date: '2026-01-05', first_season: { EL: -1 }, format: { EL: '5' }, closes: {} }
};

test('league rules come from config', () => {
    assert.deepEqual(PC_LEAGUES, ['UL', 'EL', 'AL']);
    assert.deepEqual([hasDivisions('UL', config), hasQ2('UL', config), hasTyreRule('UL', config)], [false, true, true]);
    // Not decided yet (null): off.
    assert.deepEqual([hasDivisions('EL', config), hasQ2('EL', config), hasTyreRule('EL', config)], [false, false, false]);
    assert.equal(hasDivisions('AL', config), true);
    assert.equal(hasQ2('XX', config), false);
});

test('a league starting at season 1 the cycle after first_race_date: a season per half', () => {
    // 13-week cycles from Monday 5 Jan 2026: the second cycle starts on 6 Apr 2026.
    const at = date => getWindow('EL', config, Date.parse(`${date}T12:00:00Z`)).roundName;
    assert.equal(at('2026-04-06'), 'ELS1R1');
    assert.equal(at('2026-05-18'), 'ELS2R1');
    assert.equal(at('2026-07-06'), 'ELS3R1');
    assert.equal(getWindow('EL', config, Date.parse('2026-05-12T12:00:00Z')).open, false); // break between S1 and S2
    // The cycle before its S1 doesn't exist for it (no "ELS-1R2" or "ELS0R1").
    for (const day of ['2026-01-12', '2026-02-10', '2026-02-17', '2026-04-01']) {
        assert.equal(getWindow('EL', config, Date.parse(`${day}T12:00:00Z`)).status, 'before', day);
    }
});

test('the grid follows the same seasons, and S1A -> S1 is only a new name', () => {
    const key = date => currentSeason('EL', config, Date.parse(`${date}T12:00:00Z`)).key;
    assert.deepEqual(['2026-03-25', '2026-04-06', '2026-05-05', '2026-05-12', '2026-06-25', '2026-07-06'].map(key), ['S1', 'S1', 'S1', 'S2', 'S3', 'S3']);
    assert.equal(onlyRenamed('S1A', 'S1'), true);
    for (const [stored, now] of [['S1', 'S2'], ['S1A', 'S1B'], ['S1B', 'S2'], ['S1B', 'S1'], ['S1A', 'S2'], ['S1', 'S1'], [undefined, 'S1']]) {
        assert.equal(onlyRenamed(stored, now), false, `${stored} -> ${now}`);
    }
});
