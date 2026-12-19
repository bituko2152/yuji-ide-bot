const test = require('node:test');
const assert = require('node:assert');
const store = require('../services/contracts/contractStore');
const { handleContractButton } = require('../services/core/buttonHandler');

// An offer in memory and a click on it; lateAnswer: Discord no longer takes the answer.
function click(t, contract, { action = 'decline', buttons = 1, lateAnswer = false } = {}) {
    t.mock.method(store, 'getContract', () => contract);
    t.mock.method(store, 'updateContract', (id, change) => { change(contract); return contract; });
    t.mock.method(console, 'log', () => { });
    t.mock.method(console, 'error', () => { });
    const calls = [];
    const interaction = {
        customId: `contract_${action}_abc`,
        user: { id: '1', tag: 'driver' },
        message: {
            embeds: [{ title: 'Offer' }],
            components: Array(buttons).fill({}),
            edit: async view => { calls.push(['edit', view]); }
        },
        update: async view => {
            if (lateAnswer) throw new Error('Unknown interaction');
            calls.push(['update', view]);
        },
        reply: async view => { calls.push(['reply', view]); }
    };
    return handleContractButton(interaction).then(() => calls);
}

const status = view => view.embeds[0].toJSON().fields[0].value;

test('an answer that reaches Discord too late still shows on the offer', async t => {
    const contract = { toUserId: '1', status: 'pending' };
    const [[how, view], ...rest] = await click(t, contract, { lateAnswer: true });
    assert.equal(how, 'edit');
    assert.equal(rest.length, 0);
    assert.deepEqual(view.components, []);
    assert.match(status(view), /Declined by <@1>/);
    assert.equal(contract.status, 'declined');
});

test('a click on an accepted offer that still has its buttons shows the outcome', async t => {
    const contract = { toUserId: '1', status: 'accepted', grantAt: 5000 };
    const [[how, view]] = await click(t, contract, { action: 'accept' });
    assert.equal(how, 'update');
    assert.deepEqual(view.components, []);
    assert.match(status(view), /Accepted by <@1>.*<t:5:R>/);
    assert.equal(contract.grantAt, 5000); // the 24 h don't start again
});
