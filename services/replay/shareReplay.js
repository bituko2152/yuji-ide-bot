const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ModalBuilder,
    PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const { readConfig } = require('../core/config');
const { dataFile, readJson, writeJson } = require('../core/jsonStore');
const { openButtonRow, replayOf } = require('./webLink');

/*
 * "Share replay" (Apps menu on a Yuji replay): Discord greys out the buttons
 * inside a forward, so instead Yuji posts an exact copy of the replay (text and
 * file, no pings) in the channels picked, with a working "Open in browser" button.
 * For the staff: whoever can see the channel replays are posted in (results.channel).
 * The picker lists the channels last shared to, and a search over every server
 * Yuji is in; only channels where both the person and Yuji can post show up.
 */

const PREFIX = 'rshare:';
const RECENT_FILE = dataFile('replayShare.json');
const MAX_RECENT = 25;
const MAX_OPTIONS = 25;
const MAX_PICKS = 10; // keeps the picker and the final report under Discord's 2000 characters
const NAME_LEN = 40;
const DOWNLOAD_MS = 60 * 1000;
const SESSION_MS = 30 * 60 * 1000;
const TEXT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const BOT_NEEDS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];
const USER_NEEDS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];

// One picker per use of the command, by the interaction's id.
const sessions = new Map();

const ephemeral = content => ({ content, flags: MessageFlags.Ephemeral });
const trim = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const label = c => `**#${trim(c.name, NAME_LEN)}** (${trim(c.guildName, NAME_LEN)})`;

async function isStaff(interaction) {
    const id = readConfig().results?.channel;
    if (!id) return false;
    const channel = await interaction.client.channels.fetch(id).catch(() => null);
    // The member of the replays' server, fetched: the command may be used from another server.
    const member = channel && await channel.guild.members.fetch(interaction.user.id).catch(() => null);
    return Boolean(member && channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel));
}

// The channels, in every server Yuji is in, where both the person and Yuji can post the copy.
async function destinations(client, userId) {
    const found = new Map();
    for (const guild of client.guilds.cache.values()) {
        const member = await guild.members.fetch(userId).catch(() => null);
        if (!member || !guild.members.me) continue;
        const channels = [...guild.channels.cache.values()]
            .filter(c => TEXT_TYPES.includes(c.type)
                && c.permissionsFor(guild.members.me)?.has(BOT_NEEDS)
                && c.permissionsFor(member)?.has(USER_NEEDS))
            .sort((a, b) => a.rawPosition - b.rawPosition);
        for (const c of channels) found.set(c.id, { id: c.id, name: c.name, guildId: guild.id, guildName: guild.name });
    }
    return found;
}

const recentOf = userId => readJson(RECENT_FILE)[userId] || [];
function remember(userId, channelIds) {
    const all = readJson(RECENT_FILE);
    all[userId] = [...new Set([...channelIds, ...(all[userId] || [])])].slice(0, MAX_RECENT);
    writeJson(RECENT_FILE, all);
}

// Channels matching a search, the person's current server first.
function search(session, query) {
    const q = query.toLowerCase().replace(/^#/, '').trim();
    return [...session.channels.values()]
        .filter(c => c.name.toLowerCase().includes(q))
        .sort((a, b) => (b.guildId === session.guildId) - (a.guildId === session.guildId))
        .slice(0, MAX_OPTIONS)
        .map(c => c.id);
}

function view(session) {
    const id = action => `${PREFIX}${session.id}:${action}`;
    const picked = session.picked.map(c => session.channels.get(c)).filter(Boolean);
    const lines = [`**Share replay** · \`${session.fileName}\``];
    lines.push(picked.length
        ? `Sending to (${picked.length}/${MAX_PICKS}): ${picked.map(label).join(', ')}`
        : 'Pick the channels to share it to.');
    if (session.query !== null) {
        lines.push(session.list.length ? `-# Channels matching "${session.query}".` : `-# No channel matches "${session.query}": search again.`);
    } else {
        lines.push(session.list.length ? '-# Your recent channels. Search to find any other.' : '-# Search a channel to share it to.');
    }

    const rows = [];
    if (session.list.length) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(id('pick'))
            .setPlaceholder('Pick channels')
            .setMinValues(0)
            .setMaxValues(Math.max(1, Math.min(session.list.length, MAX_PICKS - session.picked.filter(c => !session.list.includes(c)).length)))
            .addOptions(session.list.map(c => session.channels.get(c)).map(c => ({
                label: trim(`#${c.name}`, 100),
                description: trim(c.guildName, 100),
                value: c.id,
                default: session.picked.includes(c.id)
            })))));
    }
    rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(id('search')).setLabel('Search').setEmoji('🔍').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(id('send')).setLabel('Send').setStyle(ButtonStyle.Primary).setDisabled(!picked.length)));
    return { content: lines.join('\n'), components: rows };
}

// Apps -> Share replay.
async function startShare(interaction) {
    const message = interaction.targetMessage;
    const replay = replayOf(message, interaction.client.user.id);
    if (!replay) return interaction.reply(ephemeral('❌ There is no Yuji replay in this message.'));
    if (!(await isStaff(interaction))) return interaction.reply(ephemeral('❌ Only the staff can share replays.'));

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    for (const [key, s] of sessions) if (Date.now() - s.at > SESSION_MS) sessions.delete(key);

    const channels = await destinations(interaction.client, interaction.user.id);
    const session = {
        id: interaction.id,
        userId: interaction.user.id,
        guildId: interaction.guildId,
        source: { channelId: message.channelId, messageId: message.id },
        fileName: replay.name,
        channels,
        list: recentOf(interaction.user.id).filter(c => channels.has(c)).slice(0, MAX_OPTIONS),
        picked: [],
        query: null,
        at: Date.now()
    };
    sessions.set(session.id, session);
    return interaction.editReply(view(session));
}

// Posts the copies and says where they went.
async function send(interaction, session) {
    sessions.delete(session.id);
    await interaction.update({ content: `📤 Sharing \`${session.fileName}\`…`, components: [] });

    const source = await interaction.client.channels.fetch(session.source.channelId)
        .then(c => c.messages.fetch(session.source.messageId)).catch(() => null);
    if (!replayOf(source, interaction.client.user.id)) {
        return interaction.editReply("❌ The replay message was deleted: there's nothing to share.");
    }
    // Every file of the message, as it is (fresh links, as the message was just fetched).
    const files = [];
    for (const a of source.attachments.values()) {
        try {
            const res = await fetch(a.url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
            if (!res.ok) throw new Error(`Discord answered ${res.status}`);
            files.push({ attachment: Buffer.from(await res.arrayBuffer()), name: a.name });
        } catch (error) {
            return interaction.editReply(`❌ Couldn't download \`${a.name}\` (${error.message}). Nothing was shared: try again.`);
        }
    }

    const done = [], failed = [], worked = [];
    for (const channelId of session.picked) {
        const known = session.channels.get(channelId);
        try {
            const channel = await interaction.client.channels.fetch(channelId);
            const member = await channel.guild.members.fetch(session.userId);
            if (!channel.permissionsFor(member)?.has(USER_NEEDS) || !channel.permissionsFor(channel.guild.members.me)?.has(BOT_NEEDS)) {
                throw new Error('no permission to post there');
            }
            const copy = await channel.send({
                content: source.content || undefined,
                embeds: source.embeds,
                files,
                components: [openButtonRow()],
                allowedMentions: { parse: [] }
            });
            done.push(`✅ [#${trim(channel.name, NAME_LEN)}](${copy.url}) (${trim(channel.guild.name, NAME_LEN)})`);
            worked.push(channelId);
        } catch (error) {
            failed.push(`❌ #${trim(known?.name || channelId, NAME_LEN)}: ${trim(error.message, 80)}`);
        }
    }
    if (worked.length) remember(session.userId, worked);
    return interaction.editReply(trim([`**Shared** \`${trim(session.fileName, 80)}\``, ...done, ...failed].join('\n'), 2000));
}

const isShareComponent = id => typeof id === 'string' && id.startsWith(PREFIX);

async function handleShareComponent(interaction) {
    const [sessionId, action] = interaction.customId.slice(PREFIX.length).split(':');
    const session = sessions.get(sessionId);
    if (!session || session.userId !== interaction.user.id) {
        return interaction.reply(ephemeral('⌛ This menu expired. Use Apps → Share replay again.'));
    }
    session.at = Date.now();

    if (action === 'pick') {
        session.picked = [...session.picked.filter(c => !session.list.includes(c)), ...interaction.values].slice(0, MAX_PICKS);
        return interaction.update(view(session));
    }
    if (action === 'search') {
        return interaction.showModal(new ModalBuilder()
            .setCustomId(`${PREFIX}${session.id}:find`)
            .setTitle('Search a channel')
            .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
                .setCustomId('q').setLabel('Channel name').setPlaceholder('race-footage')
                .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100))));
    }
    if (action === 'find') {
        session.query = interaction.fields.getTextInputValue('q').trim();
        session.list = search(session, session.query);
        return interaction.update(view(session));
    }
    if (action === 'send' && session.picked.length) return send(interaction, session);
    return interaction.deferUpdate();
}

module.exports = { startShare, isShareComponent, handleShareComponent, search, view };
