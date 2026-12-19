const { SlashCommandBuilder } = require('discord.js');
const { execute } = require('../services/liveries/liveryService');

// Team owners: put their team's livery on the website, from the league's media channel.
module.exports = {
    data: new SlashCommandBuilder()
        .setName('livery')
        .setDescription('Team owners: upload your team\'s livery to the website')
        .addAttachmentOption(o => o.setName('image').setDescription('The livery (PNG)').setRequired(true))
        .addStringOption(o => o.setName('type').setDescription('Main livery or a special one').setRequired(true)
            .addChoices({ name: 'Main', value: 'main' }, { name: 'Special', value: 'special' }))
        .addStringOption(o => o.setName('season').setDescription('Season, e.g. 26 (A/B seasons: 1A or 1B)').setRequired(true).setMaxLength(5))
        .addIntegerOption(o => o.setName('round').setDescription('Special only: the round it is for').setMinValue(1).setMaxValue(30))
        .addStringOption(o => o.setName('note').setDescription('Optional, e.g. "Poland Special"').setMaxLength(60)),
    execute
};
