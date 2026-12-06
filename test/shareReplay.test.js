const test = require('node:test');
const assert = require('node:assert');
const { search, view, isShareComponent } = require('../services/replay/shareReplay');

const channels = new Map([
    ['1', { id: '1', name: '🤖｜yuji-ide-club-house', guildId: 'pc', guildName: 'UR2D eSports' }],
    ['2', { id: '2', name: '🎥｜race-footage', guildId: 'mobile', guildName: 'UR2D2 Mobile & Console' }],
    ['3', { id: '3', name: 'race-footage', guildId: 'pc', guildName: 'UR2D eSports' }],
    ['4', { id: '4', name: 'general', guildId: 'mobile', guildName: 'UR2D2 Mobile & Console' }]
]);
const session = (extra = {}) => ({ id: 's1', guildId: 'pc', fileName: 'AL_R4_race_replay.html', channels, list: [], picked: [], query: null, ...extra });

test('search finds channels by part of the name, the current server first', () => {
    assert.deepStrictEqual(search(session(), 'race-foot'), ['3', '2']);
    assert.deepStrictEqual(search(session(), '#GENERAL'), ['4']);
    assert.deepStrictEqual(search(session(), 'nothing'), []);
});

test('the picker: Send only once a channel is picked, picked channels listed', () => {
    const empty = view(session());
    assert.strictEqual(empty.components.length, 1);
    assert.ok(empty.components[0].components[1].data.disabled);
    assert.match(empty.content, /Search a channel/);

    const picked = view(session({ list: ['2', '3'], picked: ['2'], query: 'race' }));
    const select = picked.components[0].components[0];
    assert.strictEqual(select.options.length, 2);
    assert.ok(select.options[0].data.default);
    assert.ok(!picked.components[1].components[1].data.disabled);
    assert.match(picked.content, /Sending to \(1\/10\): \*\*#🎥｜race-footage\*\* \(UR2D2 Mobile & Console\)/);
    assert.strictEqual(select.data.custom_id, 'rshare:s1:pick');
    assert.ok(isShareComponent(select.data.custom_id));
    assert.ok(!isShareComponent('replay_web'));
});
