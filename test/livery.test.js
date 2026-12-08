const test = require('node:test');
const assert = require('node:assert');
const { parseSeason, liveryPath, leagueOfChannel, isPng } = require('../services/liveries/liveryService');

test('parseSeason reads plain and A/B seasons', () => {
    assert.deepStrictEqual(parseSeason('26'), { number: 26, division: null });
    assert.deepStrictEqual(parseSeason(' 23a '), { number: 23, division: 'A' });
    assert.deepStrictEqual(parseSeason('S23B'), { number: 23, division: 'B' });
    assert.strictEqual(parseSeason('23C'), null);
    assert.strictEqual(parseSeason('abc'), null);
    assert.strictEqual(parseSeason(''), null);
});

test('liveryPath follows the website names', () => {
    assert.strictEqual(liveryPath('UL', { number: 26, division: null }, 'LSA', null), 'liveries/UL/S26/UL_S26_LSA.png');
    assert.strictEqual(liveryPath('JL', { number: 23, division: 'A' }, 'TCR', 3), 'liveries/JL/S23A/JL_S23A_TCR_R3.png');
});

test('leagueOfChannel only knows UL, CL and JL media channels', () => {
    const config = { leagues: { UL: { channels: { media: '1' } }, AL: { channels: { media: '2' } } } };
    assert.strictEqual(leagueOfChannel('1', config), 'UL');
    assert.strictEqual(leagueOfChannel('2', config), null);
    assert.strictEqual(leagueOfChannel('3', config), null);
});

test('isPng checks the PNG signature', () => {
    assert.ok(isPng(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)])));
    assert.ok(!isPng(Buffer.from('GIF89a......')));
});

test('pngSize reads the header', () => {
    const buf = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf);
    buf.writeUInt32BE(109, 16);
    buf.writeUInt32BE(45, 20);
    assert.deepStrictEqual(require('../services/liveries/liveryService').pngSize(buf), { width: 109, height: 45 });
});
