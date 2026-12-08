const { Collection } = require('discord.js');

/**
 * Every member of a server, over REST: the gateway's full member list
 * (members.fetch()) is refused when asked twice within 30 s. Throws if it
 * can't be read whole.
 */
async function allMembers(guild) {
    const members = new Collection();
    let after;
    for (;;) {
        const page = await guild.members.list({ limit: 1000, after });
        for (const [id, member] of page) members.set(id, member);
        if (page.size < 1000) return members;
        after = [...page.keys()].reduce((a, b) => (BigInt(a) > BigInt(b) ? a : b));
    }
}

module.exports = { allMembers };
