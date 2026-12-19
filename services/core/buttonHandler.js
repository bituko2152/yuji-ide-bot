const { EmbedBuilder, MessageFlags } = require('discord.js');
const contractStore = require('../contracts/contractStore');
const { handleReportComponent, isReportComponent } = require('../reports/reportService');
const { handleStarterButton } = require('../starters/starterService');
const { handleRaceCheckButton } = require('../racecheck/raceCheckService');
const { handleUploadComponent, isUploadComponent } = require('../results/resultsUpload');
const { handleButton: handleDotdButton, isDotdButton } = require('../dotd/dotdService');
const { isReplayButton, handleReplayButton } = require('../replay/webLink');

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/** The offer's embed with its outcome, from what's stored. */
function outcomeEmbed(embed, contract) {
    const declined = contract.status === 'declined';
    return EmbedBuilder.from(embed)
        .setColor(declined ? '#e74c3c' : '#2ecc71')
        .addFields({
            name: 'Status',
            value: declined
                ? `❌ Declined by <@${contract.toUserId}>`
                : `✅ Accepted by <@${contract.toUserId}> — the team and league roles will be granted automatically <t:${Math.floor(contract.grantAt / 1000)}:R>.`
        });
}

/**
 * Shows the outcome on the offer, for everyone, and removes its buttons. If
 * Discord got our answer too late (over 3 s: "Unknown interaction"), the
 * message is edited as a normal one, which has no time limit.
 */
async function showOutcome(interaction, contract) {
    const view = { embeds: [outcomeEmbed(interaction.message.embeds[0], contract)], components: [] };
    await interaction.update(view).catch(err => {
        console.error(`⚠️ [Contracts] Answer to ${interaction.user.tag} failed (${err.message}): editing the offer instead.`);
        return interaction.message.edit(view);
    });
}

async function handleContractButton(interaction) {
    const [, action, contractId] = interaction.customId.split('_'); // contract_accept_<id> / contract_decline_<id>
    const contract = contractStore.getContract(contractId);

    if (!contract) {
        return interaction.reply({ content: "⚠️ This offer no longer exists or is too old.", flags: MessageFlags.Ephemeral });
    }
    if (interaction.user.id !== contract.toUserId) {
        return interaction.reply({ content: '❌ This offer is not for you.', flags: MessageFlags.Ephemeral });
    }
    if (contract.status !== 'pending') {
        // Already answered but the buttons are still there: the outcome was never shown.
        if (interaction.message.components.length) return showOutcome(interaction, contract);
        return interaction.reply({ content: `⚠️ This offer was already **${contract.status}**.`, flags: MessageFlags.Ephemeral });
    }

    // A league that no longer exists (CL and JL became EL): the offer can only be declined.
    if (action === 'accept' && !require('./config').readConfig().league_channels?.[contract.categoria]) {
        return interaction.reply({ content: `❌ **${contract.categoria}** no longer exists: ask the team for a new offer.`, flags: MessageFlags.Ephemeral });
    }

    if (action === 'decline') {
        const declined = contractStore.updateContract(contractId, c => { c.status = 'declined'; });
        console.log(`❌ [Contracts] ${interaction.user.tag} declined the ${contract.seatLabel} offer from ${contract.teamName} (${contract.categoria}).`);
        return showOutcome(interaction, declined);
    }

    if (action === 'accept') {
        const { waitingFor } = require('../../commands/contract');
        const { hasFreeSeat } = require('../lineups/lineupService');
        if (!hasFreeSeat(contract.categoria, contract.teamRoleId, contract.seatType, waitingFor(contract.categoria, contract.teamRoleId, contract.seatType))) {
            return interaction.reply({ content: '❌ That seat was filled in the meantime: the team has to /release someone first.', flags: MessageFlags.Ephemeral });
        }
        const now = Date.now();
        const grantAt = now + TWENTY_FOUR_HOURS_MS;
        const accepted = contractStore.updateContract(contractId, c => {
            c.status = 'accepted';
            c.acceptedAt = now;
            c.grantAt = grantAt;
        });
        console.log(`🤝 [Contracts] ${interaction.user.tag} accepted the ${contract.seatLabel} offer from ${contract.teamName} (${contract.categoria}); roles in 24 h.`);
        return showOutcome(interaction, accepted);
    }
}

async function handleButtonInteraction(interaction) {
    if (!interaction.isButton()) return false;

    if (isReportComponent(interaction.customId)) {
        await handleReportComponent(interaction);
        return true;
    }
    if (interaction.customId.startsWith('contract_')) {
        await handleContractButton(interaction);
        return true;
    }
    if (interaction.customId.startsWith('stw:')) {
        await require('../stewards/stewardService').handleComponent(interaction);
        return true;
    }
    if (interaction.customId.startsWith('release_')) {
        await require('../../commands/release').handleReleaseButton(interaction);
        return true;
    }
    if (interaction.customId.startsWith('starter_')) {
        await handleStarterButton(interaction);
        return true;
    }
    if (interaction.customId.startsWith('racecheck_')) {
        await handleRaceCheckButton(interaction);
        return true;
    }
    if (isUploadComponent(interaction.customId)) {
        await handleUploadComponent(interaction);
        return true;
    }
    if (isDotdButton(interaction.customId)) {
        await handleDotdButton(interaction);
        return true;
    }
    if (isReplayButton(interaction.customId)) {
        await handleReplayButton(interaction);
        return true;
    }
    return false;
}

module.exports = { handleButtonInteraction, handleContractButton };
