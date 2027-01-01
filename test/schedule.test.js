const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRounds, readCalendars, roundThisWeek } = require('../services/mocks/leagueSchedule');

const day = d => d.toISOString().slice(0, 10);
const line = (n, date, laps) => `> ${n}. 🇨🇳 🌦️ [Shanghai](https://steamcommunity.com/sharedfiles/filedetails/?id=3866678835) (Guzz1man) - Chinese Grand Prix: <t:1798570200:t> ${date} (${laps})`;

test('calendar posted in December for January: the rounds are in the next year', () => {
    const rounds = parseRounds([line(1, '3rd of January', '39 Laps'), line(2, '14th of March', '37 Laps')].join('\n'), new Date('2026-12-30T20:02:31Z'));
    assert.deepEqual(rounds.map(r => day(r.date)), ['2027-01-03', '2027-03-14']);
    assert.deepEqual([rounds[0].track, rounds[0].laps, rounds[0].rain], ['3866678835', 39, 10]);
});

test('calendar posted once the season has started, or crossing new year', () => {
    assert.equal(day(parseRounds(line(1, '5th of July', '40 Laps'), new Date('2026-07-11T22:00:00Z'))[0].date), '2026-07-05');
    const rounds = parseRounds([line(1, '20th of December', '40 Laps'), line(2, '3rd of January', '40 Laps')].join('\n'), new Date('2026-12-01T00:00:00Z'));
    assert.deepEqual(rounds.map(r => day(r.date)), ['2026-12-20', '2027-01-03']);
    assert.equal(day(parseRounds(line(1, '28th of December', '40 Laps'), new Date('2027-01-02T00:00:00Z'))[0].date), '2026-12-28');
});

test('sprint & feature laps: the longer race; rounds still TBA are skipped', () => {
    const posted = new Date('2026-12-30T20:03:03Z');
    assert.equal(parseRounds(line(1, '3rd of January', '9 lap Sprint & 22 Lap Feature'), posted)[0].laps, 22);
    assert.equal(parseRounds(line(1, '3rd of January', '10 & 26 Laps'), posted)[0].laps, 26);
    assert.deepEqual(parseRounds(line(3, '17th of January', 'TBA Laps'), posted), []);
});

test('the channel: its two newest calendars, and this week\'s round', async () => {
    const posts = [['2026-09-22', '4th of October'], ['2026-12-30', '3rd of January'], ['2026-07-11', '5th of July']]
        .map(([posted, date], i) => [String(i), { content: line(1, date, '39 Laps'), createdTimestamp: Date.parse(posted) }]);
    const client = { channels: { fetch: async id => { if (id !== 'ok') throw new Error('Missing Access'); return { messages: { fetch: async () => new Map(posts) } }; } } };
    assert.deepEqual((await readCalendars(client, 'ok')).map(c => day(c[0].date)), ['2027-01-03', '2026-10-04']);
    assert.equal(day((await roundThisWeek(client, 'ok', new Date('2027-01-01T19:50:00Z'))).date), '2027-01-03');
    assert.equal(await roundThisWeek(client, 'ok', new Date('2027-01-13T19:50:00Z')), null);
    assert.equal(await readCalendars(client, 'hidden'), null);
    assert.equal(await roundThisWeek(client, 'hidden'), null);
});
