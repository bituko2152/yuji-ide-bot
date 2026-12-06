const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { viewerUrl, replayOf } = require('../services/replay/webLink');

const att = { name: 'UL_S5_Monza_race_replay.html', url: 'https://cdn.discordapp.com/attachments/111/222/UL_S5_Monza_race_replay.html?ex=6a1b2c3d&is=6a19dabd&hm=abc123&' };

test('the viewer link carries the attachment path and signature after the #', () => {
    const url = viewerUrl(att);
    assert.strictEqual(url, 'https://bituko2152.github.io/yuji-ide-bot/replay/#attachments/111/222/UL_S5_Monza_race_replay.html?ex=6a1b2c3d&is=6a19dabd&hm=abc123&');
    assert.ok(url.length <= 512);
});

test('the viewer page accepts the links the bot makes', () => {
    const page = fs.readFileSync(path.join(__dirname, '../docs/replay/index.html'), 'utf8');
    const rule = new RegExp(page.match(/if \(!\/(.+?)\/\.test\(path\)\)/)[1]);
    assert.ok(rule.test(decodeURIComponent(viewerUrl(att).split('#')[1])));
    assert.ok(!rule.test('https://evil.example/x.html?a'));
});

test('only the bot\'s own _replay.html attachments count', () => {
    const message = { author: { id: 'bot' }, attachments: new Map([['1', { name: 'results.csv' }], ['2', att]]) };
    assert.strictEqual(replayOf(message, 'bot'), att);
    assert.strictEqual(replayOf({ ...message, author: { id: 'someone' } }, 'bot'), undefined);
    assert.strictEqual(replayOf({ author: { id: 'bot' }, attachments: new Map([['1', { name: 'page.html' }]]) }, 'bot'), undefined);
});
