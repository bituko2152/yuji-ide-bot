const { ContextMenuCommandBuilder, ApplicationCommandType, InteractionContextType } = require('discord.js');
const { sendLink } = require('../services/replay/webLink');

// Right click (long press on a phone) a replay message -> Apps -> Open replay in browser.
// Works on any replay, including the ones posted before the "Open in browser" button
// and the ones forwarded to another channel or server.
module.exports = {
    // Registered for every server Yuji is in (and its DMs), not only the main one.
    global: true,

    data: new ContextMenuCommandBuilder()
        .setName('Open replay in browser')
        .setType(ApplicationCommandType.Message)
        .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM),

    execute: interaction => sendLink(interaction, interaction.targetMessage)
};
