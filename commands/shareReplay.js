const { ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const { startShare } = require('../services/replay/shareReplay');

// Right click (long press on a phone) a replay -> Apps -> Share replay: Yuji posts an
// exact copy in the channels picked, with a working "Open in browser" button
// (a Discord forward greys it out). Staff only: checked when it's used.
module.exports = {
    // Registered for every server Yuji is in, as replays are shared to other servers.
    global: true,

    data: new ContextMenuCommandBuilder()
        .setName('Share replay')
        .setType(ApplicationCommandType.Message)
        .setContexts(InteractionContextType.Guild),

    execute: startShare
};
