const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, MessageReferenceType } = require('discord.js');

/*
 * "Open in browser" for replays: phones (iPhones above all) can't open an .html
 * attachment from Discord. The viewer page (docs/replay, on GitHub Pages)
 * downloads the attachment and plays it in the browser instead.
 * Discord's attachment links expire after about a day, so the link isn't put
 * in the message: the button (new replays) or "Apps -> Open replay in browser"
 * (any replay) answers the person who asked with a freshly signed one.
 */

const VIEWER = 'https://bituko2152.github.io/yuji-ide-bot/replay/';
const BUTTON_ID = 'replay_web';
const MAX_BUTTON_URL = 512;

const openButtonRow = () => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BUTTON_ID).setLabel('Open in browser').setEmoji('🌐').setStyle(ButtonStyle.Secondary));

// Only Yuji's own replays: any other .html would run on the viewer's site.
const replayOf = (message, botId) => (message?.author?.id === botId
    ? [...(message.attachments?.values() || [])].find(a => /_replay\.html$/i.test(a.name || ''))
    : undefined);

// Viewer link: the attachment's path and signature after the # (never sent to GitHub).
function viewerUrl(attachment) {
    const u = new URL(attachment.url);
    return `${VIEWER}#${u.pathname.slice(1)}${u.search}`;
}

// A forward is the forwarder's message with a copy of the original inside:
// the original is fetched (Yuji's own, with a fresh link) when Yuji can still read it.
async function originalOf(message) {
    const ref = message?.reference;
    if (ref?.type !== MessageReferenceType.Forward || !ref.messageId) return null;
    try {
        const channel = await message.client.channels.fetch(ref.channelId);
        return await channel.messages.fetch(ref.messageId);
    } catch {
        return null;
    }
}

// The button's message, or the message picked with the context menu.
async function sendLink(interaction, message) {
    const botId = interaction.client.user.id;
    let replay = replayOf(message, botId);
    if (!replay && message?.reference?.type === MessageReferenceType.Forward) {
        replay = replayOf(await originalOf(message), botId);
        if (!replay) {
            return interaction.reply({
                content: "❌ I can't open this forward: the original replay was deleted or is in a channel I can't read.",
                flags: MessageFlags.Ephemeral
            });
        }
    }
    if (!replay) return interaction.reply({ content: '❌ There is no Yuji replay in this message.', flags: MessageFlags.Ephemeral });
    const url = viewerUrl(replay);
    const row = url.length <= MAX_BUTTON_URL
        ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Watch the replay').setEmoji('▶️').setStyle(ButtonStyle.Link).setURL(url))]
        : [];
    return interaction.reply({
        content: `🌐 [Open the replay in your browser](<${url}>)\n-# The link works for about a day; press the button again for a new one.`,
        components: row,
        flags: MessageFlags.Ephemeral
    });
}

const isReplayButton = id => id === BUTTON_ID;
const handleReplayButton = interaction => sendLink(interaction, interaction.message);

module.exports = { openButtonRow, isReplayButton, handleReplayButton, sendLink, viewerUrl, replayOf };
