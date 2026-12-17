const { SlashCommandBuilder } = require('discord.js');
const stewards = require('../services/stewards/stewardService');

// Mobile server: Head Stewards see how many closed votes each steward voted in.
module.exports = {
    extraServersOnly: true,
    data: new SlashCommandBuilder()
        .setName('steward-activity')
        .setDescription('Head Stewards: how many closed votes each steward voted in')
        .addStringOption(o => o.setName('period').setDescription('Default: last 30 days')
            .addChoices(
                { name: 'Last 7 days', value: '7' },
                { name: 'Last 30 days', value: '30' },
                { name: 'Last 90 days', value: '90' },
                { name: 'This season', value: 'season' }
            )),

    execute: interaction => stewards.showActivity(interaction)
};
