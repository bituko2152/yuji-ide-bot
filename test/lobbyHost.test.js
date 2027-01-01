const { test } = require('node:test');
const assert = require('node:assert');
const dgram = require('dgram');
const { EventEmitter } = require('events');
const { createLobbyHost } = require('../services/mocks/lobbyHost');

// A lobby on a fake socket: nothing reaches the game's server.
function fakeLobby(t, opts) {
    const sent = [];
    const socket = new EventEmitter();
    socket.bind = cb => cb();
    socket.close = () => {};
    socket.send = buf => sent.push(buf.toString('utf-8').split('\n\0').map(f => f.replace(/~$/, '')));
    t.mock.method(dgram, 'createSocket', () => socket);
    const host = createLobbyHost({ name: 'Test', log: () => {}, ...opts });
    t.after(() => host.close());
    let id = 0;
    const receive = text => socket.emit('message', Buffer.from(`${text}~|1|${++id}|`));
    receive('*Registered|x|77|');
    // The newest lobby row of a player: [name, team, seat, points, 1, id, number, ...]
    const row = name => sent.filter(f => f[3] === '*31' && f[7] === name).at(-1)?.slice(7);
    return { host, sent, receive, row };
}

test('changing livery in the lobby changes the team shown, not just the number', t => {
    const { receive, row } = fakeLobby(t, { carClass: '3856308609', className: 'FeS FL Official' });
    receive('*1|1/2/3:abc|Nikhil|4|50');
    assert.deepStrictEqual([row('Nikhil')[1], row('Nikhil')[6]], ['4', '4']);
    receive('*2|1/2/3:abc|9|2');
    assert.deepStrictEqual([row('Nikhil')[1], row('Nikhil')[2], row('Nikhil')[6]], ['9', '2', '9']);
});

test('Formula A: the number is not the team (as a real host answered in the captures)', t => {
    const { receive, row } = fakeLobby(t, {});
    receive('*1|1/2/3:abc|Player|3|87');
    assert.deepStrictEqual([row('Player')[1], row('Player')[6]], ['2', '3']);
    receive('*2|1/2/3:abc|8|1');
    assert.deepStrictEqual([row('Player')[1], row('Player')[6]], ['6', '8']);
    receive('*2|1/2/3:abc|99|1'); // no such car: stays as it was
    assert.deepStrictEqual([row('Player')[1], row('Player')[6]], ['6', '8']);
});

test('the lobby has the league settings of Season 27', t => {
    const { sent } = fakeLobby(t, { carClass: '3856308609' });
    const settings = sent.find(f => f[3] === '*33' && f[4] === '1').slice(6); // class, class, laps, then the rest
    assert.strictEqual(settings[3 + 2], '0.75'); // tyre wear
    // pit speed, medium, hard, slipstream amount, length, width, decrease, increase
    assert.deepStrictEqual(settings.slice(3 + 30, 3 + 38), ['0.90', '-2', '-6', '1.10', '0.50', '0.50', '0.40', '0.10']);
});
