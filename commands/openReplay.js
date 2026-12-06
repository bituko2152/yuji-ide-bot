const { ContextMenuCommandBuilder, ApplicationCommandType } = require('discord.js');
const { sendLink } = require('../services/replay/webLink');

// Right click (long press on a phone) a replay message -> Apps -> Open replay in browser.
// Works on any replay, including the ones posted before the "Open in browser" button.
module.exports = {
    data: new ContextMenuCommandBuilder()
        .setName('Open replay in browser')
        .setType(ApplicationCommandType.Message),

    execute: interaction => sendLink(interaction, interaction.targetMessage)
};
