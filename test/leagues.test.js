const test = require('node:test');
const assert = require('node:assert/strict');
const { hasDivisions, hasQ2, hasTyreRule, PC_LEAGUES } = require('../services/core/leagues');
const { getWindow } = require('../services/starters/starterCalendar');

const config = {
    leagues: {
        UL: { q2: true, tyre_rule: true, calendar: { format: '10' } },
        EL: { q2: null, tyre_rule: null, calendar: { format: 'AB', closes: null } }
    },
    starters: { first_race_date: '2026-01-05', first_season: { EL: 0 }, format: { EL: 'AB' }, closes: {} }
};

test('league rules come from config', () => {
    assert.deepEqual(PC_LEAGUES, ['UL', 'EL', 'AL']);
    assert.deepEqual([hasDivisions('UL', config), hasQ2('UL', config), hasTyreRule('UL', config)], [false, true, true]);
    // Not decided yet (null): off.
    assert.deepEqual([hasDivisions('EL', config), hasQ2('EL', config), hasTyreRule('EL', config)], [true, false, false]);
    assert.equal(hasQ2('XX', config), false);
});

test('a league starting at season 1 the cycle after first_race_date: A/B round names', () => {
    // 13-week cycles from Monday 5 Jan 2026: the second cycle starts on 6 Apr 2026.
    const at = date => getWindow('EL', config, Date.parse(`${date}T12:00:00Z`)).roundName;
    assert.equal(at('2026-04-06'), 'ELS1AR1');
    assert.equal(at('2026-05-18'), 'ELS1BR1');
    // The cycle before its S1 doesn't exist for it (no "ELS0AR2").
    assert.equal(getWindow('EL', config, Date.parse('2026-01-12T12:00:00Z')).status, 'before');
});
