const { MessageFlags } = require('discord.js');
const { loadImage } = require('@napi-rs/canvas');
const { readConfig } = require('../core/config');
const { select, insert, update, uploadFile } = require('../core/supabase');
const { findTeam } = require('../contracts/contractCard');
const { renderLiveryCard } = require('./liveryCard');
const S = require('../starters/starterService');

/*
 * /livery: a team owner (TO) puts their team's livery on the website (Supabase)
 * and the bot shows it off in the league's media channel, pinging that team.
 *
 * Only in a media channel ("leagues.<code>.channels.media"), which also says the
 * league. The file goes to Storage "media" with the same names as the rest:
 *   liveries/UL/S26/UL_S26_LSA.png          main livery (one per season)
 *   liveries/EL/S1A/EL_S1A_TCR_R3.png     special livery (one per round)
 * and a row in "liveries". The same main livery, or the same round's special,
 * again replaces the file and the row.
 */

const { hasDivisions } = require('../core/leagues');

const LEAGUES = ['UL', 'EL']; // PC leagues; AL has no team owners
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 4096; // decoded to 64 MB at most: bigger pictures could take the bot down
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// "26" -> { number: 26, division: null }, "23a" -> { number: 23, division: 'A' }, or null.
function parseSeason(text) {
    const m = String(text || '').trim().match(/^s?(\d{1,3})\s*([ab])?$/i);
    return m ? { number: Number(m[1]), division: m[2] ? m[2].toUpperCase() : null } : null;
}

const seasonLabel = s => `S${s.number}${s.division || ''}`;

function liveryPath(league, season, short, round) {
    const s = seasonLabel(season);
    return `liveries/${league}/${s}/${league}_${s}_${short}${round ? `_R${round}` : ''}.png`;
}

// The league whose media channel this is, or null.
function leagueOfChannel(channelId, config) {
    return LEAGUES.find(code => config.leagues?.[code]?.channels?.media === channelId) || null;
}

const isPng = buf => buf.length > 24 && buf.subarray(0, 8).equals(PNG_MAGIC);

// Width and height from the PNG header, without decoding the picture.
const pngSize = buf => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

async function download(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`could not download the image (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
}

async function execute(interaction) {
    const config = readConfig();
    const league = leagueOfChannel(interaction.channelId, config);
    if (!league) {
        return interaction.reply({ content: '❌ Use this in your league\'s media channel (UL or EL).', flags: MessageFlags.Ephemeral });
    }
    const team = S.teamsOf(league, config).find(t => S.isTO(interaction.member, t.roleId, league, config));
    if (!team) {
        return interaction.reply({ content: `❌ Only a team owner (TO) of a **${league}** team can upload its livery.`, flags: MessageFlags.Ephemeral });
    }

    const file = interaction.options.getAttachment('image', true);
    const special = interaction.options.getString('type', true) === 'special';
    const season = parseSeason(interaction.options.getString('season', true));
    const round = interaction.options.getInteger('round');
    const note = interaction.options.getString('note')?.trim() || null;

    const problem =
        !season ? '❌ `season` must look like `26`, or `1A` / `1B` in seasons split in halves.' :
        season.division && !hasDivisions(league, config) ? `❌ ${league} seasons have no A or B half.` :
        !season.division && hasDivisions(league, config) ? `❌ ${league} seasons are split in halves: use e.g. \`1A\` or \`1B\`.` :
        special && !round ? '❌ A special livery needs its `round`.' :
        !special && round ? '❌ `round` is only for special liveries.' :
        !/\.png$/i.test(file.name) && file.contentType !== 'image/png' ? '❌ The image must be a PNG.' :
        file.size > MAX_BYTES ? '❌ The image is over 10 MB.' : null;
    if (problem) return interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const [lg] = await select('leagues', 'id,logo_url', { code: `eq.${league}` });
    if (!lg) return interaction.editReply(`❌ **${league}** isn't on the website.`);
    const [seasonRow] = await select('seasons', 'id', {
        league_id: `eq.${lg.id}`, number: `eq.${season.number}`,
        division: season.division ? `eq.${season.division}` : 'is.null'
    });
    if (!seasonRow) return interaction.editReply(`❌ **${league} ${seasonLabel(season)}** doesn't exist on the website.`);

    const dbTeam = await findTeam(team.name, seasonRow.id);
    if (!dbTeam) return interaction.editReply(`❌ **${team.name}** isn't on the website yet: ask the staff to add it.`);

    let png;
    try { png = await download(file.url); } catch (err) { return interaction.editReply(`❌ I ${err.message}: try again.`); }
    if (!isPng(png)) return interaction.editReply('❌ That file isn\'t a real PNG.');
    const { width, height } = pngSize(png);
    if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) {
        return interaction.editReply(`❌ The image is ${width}×${height}: at most ${MAX_SIDE}×${MAX_SIDE}.`);
    }
    // Decoded once here, so a broken file is refused before anything is saved.
    try { await loadImage(png); } catch { return interaction.editReply('❌ That PNG is damaged: export it again.'); }

    // Upload first: a failed upload leaves the website as it was.
    const imageUrl = await uploadFile('media', liveryPath(league, season, dbTeam.short_name, round), png, 'image/png');
    const [old] = await select('liveries', 'id', {
        team_id: `eq.${dbTeam.id}`, season_id: `eq.${seasonRow.id}`, is_special: `eq.${special}`,
        round: special ? `eq.${round}` : 'is.null', order: 'id.desc', limit: 1
    });
    // Same address on a replace: a version makes browsers and the CDN fetch the new picture.
    const row = { image_url: old ? `${imageUrl}?v=${Date.now()}` : imageUrl, note };
    if (old) await update('liveries', { id: `eq.${old.id}` }, row);
    else await insert('liveries', [{ ...row, team_id: dbTeam.id, season_id: seasonRow.id, round: special ? round : null, is_special: special }]);

    const what = special ? `special livery (R${round})` : 'main livery';
    let posted = null;
    try { // Saved by now: a failure from here on only loses the card.
        const card = await renderLiveryCard({
            league, season: seasonLabel(season), leagueLogoUrl: lg.logo_url,
            teamName: dbTeam.name, logoUrl: dbTeam.logo_url, color: dbTeam.color || team.color,
            special, round, car: png
        });
        posted = await interaction.channel.send({
            content: `<@&${team.roleId}>`,
            files: [{ attachment: card, name: `${league}_${seasonLabel(season)}_${dbTeam.short_name}${special ? `_R${round}` : ''}_livery.png` }],
            allowedMentions: { parse: [], roles: [team.roleId] } // only the team
        });
    } catch (err) {
        console.error(`⚠️ [Liveries] Saved, but could not post it: ${err.message}`);
    }

    console.log(`🎨 [Liveries] ${interaction.user.tag} ${old ? 'replaced' : 'uploaded'} ${dbTeam.short_name}'s ${league} ${seasonLabel(season)} ${what}.`);
    return interaction.editReply(`✅ ${old ? 'Replaced' : 'Uploaded'} **${dbTeam.name}**'s ${league} ${seasonLabel(season)} ${what} on the website.`
        + (posted ? '' : '\n⚠️ I couldn\'t post it in this channel.'));
}

module.exports = { execute, parseSeason, liveryPath, leagueOfChannel, isPng, pngSize };
