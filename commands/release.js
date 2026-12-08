const { readConfig } = require('../services/core/config');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const lineups = require('../services/lineups/lineupService');
const { teamColor } = require('../services/core/teamColors');

/*
 * /release            -> a driver leaves their team in this channel's league.
 * /release driver:@x  -> a team owner ends that driver's contract; the driver
 *                        has to agree with a button.
 * Either way, at once: the team role (and seat role) goes, the seat is freed
 * in the lineup and it's announced here. A team owner / principal who also
 * drives only stops driving: they keep the team role.
 */

const leagueOf = (config, channelId) => Object.entries(config.league_channels || {}).find(([, id]) => id === channelId)?.[0];
const teamsIn = (config, member, cat) => Object.entries(config.team_roles)
    .filter(([roleId, t]) => t.league === cat && member.roles.cache.has(roleId))
    .map(([roleId, t]) => ({ roleId, ...t }));

const seatRolesOf = (config, member, cat) => Object.values(config.seat_roles?.[cat] || {}).filter(id => id && member.roles.cache.has(id));

// Whether they run that team (owner / principal), so they keep its role when they stop driving.
// The grid decides when it knows them; without one (mobile leagues): the league manager role,
// with that team as their only team role in the league.
function runsIt(config, member, cat, team) {
    const staff = lineups.staffTeams(cat, member.id);
    if (staff.includes(team.roleId)) return true;
    if (staff.length || lineups.seatTeam(cat, member.id)) return false;
    const manager = config.league_manager_roles?.[cat];
    return Boolean(manager && member.roles.cache.has(manager) && teamsIn(config, member, cat).length === 1);
}

// Whether they drive for that team: a seat in the grid, or a seat role (mobile leagues).
const drivesFor = (config, member, cat, team) => lineups.seatTeam(cat, member.id) === team.roleId || seatRolesOf(config, member, cat).length > 0;

async function release(guild, channel, cat, team, member, endedBy) {
    const config = readConfig();
    const seatRoles = seatRolesOf(config, member, cat);
    const owner = runsIt(config, member, cat, team); // before the seat is freed
    await member.roles.remove(owner ? seatRoles : [team.roleId, ...seatRoles]);
    await lineups.releaseDriver(guild.client, cat, member.id).catch(err => console.error('❌ [Lineups] Release not shown:', err.message));
    const embed = new EmbedBuilder()
        .setColor(teamColor(team) || '#95a5a6')
        .setTitle(owner ? '👋 Driver contract ended' : '👋 Contract ended')
        .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
        .setDescription(owner
            ? `${member} no longer drives for **${team.name}** (${cat})${endedBy ? `, by mutual agreement with ${endedBy}` : ''}. They stay in the team as its owner.`
            : endedBy
                ? `${member} and **${team.name}** (${cat}) have ended their contract by mutual agreement with ${endedBy}. The team role has been removed.`
                : `${member} has left **${team.name}** (${cat}). The team role has been removed.`)
        .setTimestamp();
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => { });
    console.log(`👋 [Contracts] ${member.user.tag} ${owner ? 'stopped driving for' : 'left'} ${team.name} (${cat})${endedBy ? ', agreed with the team owner' : ''}${owner ? ', still its owner' : ''}.`);
}

// release_<accept|decline>_<teamRoleId>_<driverId>_<ownerId>
async function handleReleaseButton(interaction) {
    const [, action, teamRoleId, driverId, ownerId] = interaction.customId.split('_');
    if (interaction.user.id !== driverId) {
        return interaction.reply({ content: '❌ This is not for you.', flags: MessageFlags.Ephemeral });
    }
    const config = readConfig();
    const team = { roleId: teamRoleId, ...config.team_roles[teamRoleId] };
    const embed = EmbedBuilder.from(interaction.message.embeds[0]);
    if (action === 'decline') {
        console.log(`❌ [Contracts] ${interaction.user.tag} declined ending their contract with ${team.name} (${team.league}).`);
        return interaction.update({ embeds: [embed.setColor('#e74c3c').addFields({ name: 'Status', value: `❌ Declined by ${interaction.user}` })], components: [] });
    }
    const member = await interaction.guild.members.fetch(driverId).catch(() => null);
    if (!member?.roles.cache.has(teamRoleId)) {
        return interaction.update({ embeds: [embed.addFields({ name: 'Status', value: `⚠️ ${interaction.user} is no longer in ${team.name}.` })], components: [] });
    }
    await interaction.update({ embeds: [embed.setColor('#2ecc71').addFields({ name: 'Status', value: `✅ Agreed by ${interaction.user}` })], components: [] });
    await release(interaction.guild, interaction.channel, team.league, team, member, `<@${ownerId}>`);
}

module.exports = {
    handleReleaseButton,
    data: new SlashCommandBuilder()
        .setName('release')
        .setDescription('Leave your team, or (team owners) end a driver\'s contract by mutual agreement')
        .addUserOption(o => o.setName('driver').setDescription('Team owners: the driver whose contract ends (they must agree)')),

    async execute(interaction) {
        const config = readConfig();
        const cat = leagueOf(config, interaction.channelId);
        if (!cat) {
            return interaction.reply({ content: '❌ Use /release in your league\'s contracts channel.', flags: MessageFlags.Ephemeral });
        }
        const target = interaction.options.getUser('driver');

        if (!target || target.id === interaction.user.id) {
            // Several team roles (owner of one, driver of another): the team they drive for.
            let mine = teamsIn(config, interaction.member, cat);
            const seat = lineups.seatTeam(cat, interaction.user.id);
            if (mine.length > 1 && seat) mine = mine.filter(t => t.roleId === seat);
            const [team, other] = mine;
            if (!team) return interaction.reply({ content: `❌ You aren't in any **${cat}** team.`, flags: MessageFlags.Ephemeral });
            if (other) return interaction.reply({ content: '⚠️ You have several team roles in this league: ask an admin.', flags: MessageFlags.Ephemeral });
            const owner = runsIt(config, interaction.member, cat, team);
            if (owner && !drivesFor(config, interaction.member, cat, team)) {
                return interaction.reply({ content: `⚠️ You run **${team.name}** but don't drive for it: there's no driver contract to end.`, flags: MessageFlags.Ephemeral });
            }
            await interaction.reply({ content: owner ? `✅ You no longer drive for **${team.name}**; you stay its owner.` : `✅ You have left **${team.name}**.`, flags: MessageFlags.Ephemeral });
            return release(interaction.guild, interaction.channel, cat, team, interaction.member, null);
        }

        const managerRole = config.league_manager_roles?.[cat];
        const staffOf = lineups.staffTeams(cat, interaction.user.id);
        const owned = teamsIn(config, interaction.member, cat);
        const team = owned.find(t => staffOf.includes(t.roleId)) || (owned.length === 1 ? owned[0] : null);
        if (!team || (managerRole && !interaction.member.roles.cache.has(managerRole))) {
            return interaction.reply({ content: `❌ Only a **${cat}** team owner can end a driver's contract.`, flags: MessageFlags.Ephemeral });
        }
        const driver = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!driver?.roles.cache.has(team.roleId)) {
            return interaction.reply({ content: `❌ ${target} isn't in **${team.name}**.`, flags: MessageFlags.Ephemeral });
        }
        if (runsIt(config, driver, cat, team) && !drivesFor(config, driver, cat, team)) {
            return interaction.reply({ content: `❌ ${target} runs **${team.name}** and doesn't drive for it: there's no driver contract to end.`, flags: MessageFlags.Ephemeral });
        }
        const embed = new EmbedBuilder()
            .setColor(teamColor(team) || '#e67e22')
            .setTitle('📝 Contract termination')
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setDescription(`${interaction.user} proposes to end ${target}'s contract with **${team.name}** (${cat}) by mutual agreement.\n\n${target}, if you agree, you'll leave the team at once.`)
            .setTimestamp();
        const id = `${team.roleId}_${target.id}_${interaction.user.id}`;
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`release_accept_${id}`).setLabel('✅ Agree').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`release_decline_${id}`).setLabel('❌ Decline').setStyle(ButtonStyle.Danger)
        );
        await interaction.channel.send({ content: `${target}`, embeds: [embed], components: [row] });
        console.log(`📝 [Contracts] ${interaction.user.tag} proposed ending ${target.tag}'s contract with ${team.name} (${cat}).`);
        return interaction.reply({ content: `✅ Proposal sent to ${target}.`, flags: MessageFlags.Ephemeral });
    }
};
