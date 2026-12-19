const { dataFile, readJson, writeJson } = require('../core/jsonStore');
const { readConfig } = require('../core/config');
const { TextDisplayBuilder, MessageFlags } = require('discord.js');
const { select } = require('../core/supabase');
const { allMembers } = require('../core/members');
const { getWindow, mondayUtc, weekStartAt, WEEK_MS } = require('../starters/starterCalendar');
const { europe } = require('../core/europeTime');
const { webTeamStandings } = require('./webStandings');
const contractStore = require('../contracts/contractStore');

/*
 * The current grid of each PC league, as one message per season in the
 * league's lineup channel (config leagues.<code>.channels.lineup):
 *
 *   # UL Season 26 - Autumn 2026
 *
 *   1️⃣ 🇯🇵 🇱🇻 **OneTime Nismo RS [ONE]** | @Team
 *   Owners - 🇯🇵 @a / 🇱🇻 @b
 *   Team Principal - 🇭🇺 @c       (optional)
 *   Drivers - 🇯🇵 @d / [VACANT]
 *   Reserve - 🇱🇻 @e
 *
 * data/lineups.json keeps it for good (not cleaned up like contracts). Drivers
 * and reserves come from contracts and /release; owners also from roles (team
 * role + league manager role). Teams are the league's ones in config team_roles,
 * ordered by last season's constructors' standings (new teams last). "Edit message" on it changes the stored grid,
 * so a person can fix anything. The Monday after a season's last race (A/B
 * seasons: after A and after B) a new message is posted, seats are emptied and drivers
 * lose the team role (owners and principals keep it). Contracts that came into
 * force after that Monday are the new season's: they stay. Until the first race,
 * the teams are reordered if last season's standings change on the website.
 *
 * The mobile leagues have no grid: that Monday their drivers lose the team and
 * seat roles, and team owners only the seat role (data/seasons.json). Anyone in
 * a team without a seat role stays.
 */

const storeFile = dataFile('lineups.json');
const seasonsFile = dataFile('seasons.json'); // mobile leagues: { UMRL: 'S10' }
const VACANT = '[VACANT]';
const WHITE_FLAG = '🏳️';
const MAIN_SEATS = 2;
const RESERVE_SEATS = 1;
const CHECK_MS = 15 * 60 * 1000;
const MAX_TEXT = 4000; // a text display holds 4000 characters, a plain message only 2000
const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

function readAll() {
    return readJson(storeFile);
}
function writeAll(all) {
    writeJson(storeFile, all);
}
const lineupLeagues = config => Object.keys(config.lineups || {});

// ---------------------------------------------------------------- season

const SEASONS = ['Winter', 'Winter', 'Spring', 'Spring', 'Spring', 'Summer', 'Summer', 'Summer', 'Autumn', 'Autumn', 'Autumn', 'Winter'];

/**
 * The season whose grid is current at `now`: it starts the Monday after the
 * previous season's last race (`since`, in ms). { key: 'S26' | 'S23A', title, since }.
 */
function currentSeason(cat, config, now = Date.now()) {
    const s = config.starters;
    const first = mondayUtc(new Date(`${s.first_race_date}T00:00:00Z`));
    const idx = Math.floor((weekStartAt(now) - first) / WEEK_MS);
    let cycle = Math.floor(idx / 13);
    const pos = ((idx % 13) + 13) % 13;
    const halves = s.format[cat] === 'AB';
    const short = s.format[cat] === '5'; // EL, EMRL: every half is a season of its own
    const second = pos >= 5 && pos < 11;
    const sinceWeek = idx - (pos >= 11 ? pos - 11 : second && (halves || short) ? pos - 5 : pos + 2);
    let half = null;
    if (pos >= 11) cycle++; // after the last race: next season
    if (halves) half = second ? 'B' : 'A';
    const number = s.first_season[cat] + (short ? cycle * 2 + (second ? 1 : 0) : cycle);
    const start = new Date(first + (cycle * 13 + (half === 'B' ? 6 : 0)) * WEEK_MS);
    const season = SEASONS[start.getUTCMonth()];
    const year = start.getUTCFullYear() + (start.getUTCMonth() === 11 ? 1 : 0);
    const label = half ? `${half === 'A' ? 'Early' : 'Late'} ${season}` : season;
    const key = `S${number}${half || ''}`;
    return { key, title: `${cat} Season ${number}${half || ''} - ${label} ${year}`, since: europe(first + sinceWeek * WEEK_MS) };
}

// ---------------------------------------------------------------- text <-> grid

const MENTION = /<@!?(\d+)>/;

// "🇯🇵 <@123>" -> { flag, id }; "[VACANT]" -> null; "🇮🇹 @Big Brobb" (not a
// member Yuji can find) -> { flag, text }, kept as written.
function parsePerson(part, where) {
    const p = part.replace(/\s+/g, ' ').trim();
    if (!p || p.toLowerCase() === VACANT.toLowerCase()) return null;
    const m = p.match(MENTION);
    if (m) return { id: m[1], flag: p.slice(0, m.index).trim() || null };
    const at = p.indexOf('@');
    if (at < 0) throw new Error(`${where}: "${p}" is not a member (@name) or ${VACANT}`);
    return { text: p.slice(at), flag: p.slice(0, at).trim() || null };
}
const people = (text, where) => text.split('/').map(p => parsePerson(p, where));

/**
 * The message text -> { title, teams: [{ roleId, flag, owners, principals, drivers, reserves }] }.
 * Throws with the line that's wrong.
 */
function parseLineup(text) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const titleLine = lines.shift() || '';
    const title = titleLine.replace(/\s+/g, ' ').replace(/^#+\s*/, '').replace(/^\*\*|\*\*$/g, '').trim();
    if (!/\bSeason\s/i.test(title)) throw new Error(`First line must be the title "# … Season …", not "${titleLine}"`);
    const teams = [];
    for (const line of lines) {
        const role = line.match(/<@&(\d+)>/);
        if (role) {
            let before = line.slice(0, role.index);
            const name = before.match(/\*\*(.+?)\*\*/)?.[1].trim() || null;
            before = before.replace(/\*\*.+?\*\*/, '').replace(/\|/g, '');
            const flag = NUMBERS.reduce((t, n) => t.replace(n, ''), before).replace(/^\s*\d+[.)]?/, '').replace(/\s+/g, ' ').trim();
            teams.push({ roleId: role[1], name, flag: flag || null, owners: [], principals: [], drivers: [], reserves: [] });
            continue;
        }
        const m = line.match(/^(Owners?|(?:Team )?Principals?|Drivers?|Reserves?)\s*[-–—:]\s*(.*)$/i);
        if (!m) throw new Error(`Line not understood: "${line}"`);
        const team = teams[teams.length - 1];
        if (!team) throw new Error(`"${line}" comes before any team line (number, flag, @Team)`);
        const kind = m[1].toLowerCase().replace(/^team /, '').replace(/s$/, '');
        const list = people(m[2], line);
        if (kind === 'owner') team.owners = list.filter(Boolean);
        else if (kind === 'principal') team.principals = list.filter(Boolean);
        else if (kind === 'driver') team.drivers = list;
        else team.reserves = list;
    }
    if (!teams.length) throw new Error('No team lines (number, flags, **Team [ABC]** | @Team) found');
    for (const t of teams) {
        if (t.drivers.length > MAIN_SEATS) throw new Error(`<@&${t.roleId}> has more than ${MAIN_SEATS} drivers`);
        if (t.reserves.length > RESERVE_SEATS) throw new Error(`<@&${t.roleId}> has more than ${RESERVE_SEATS} reserve`);
        while (t.drivers.length < MAIN_SEATS) t.drivers.push(null);
        while (t.reserves.length < RESERVE_SEATS) t.reserves.push(null);
    }
    return { title, teams };
}

// ISO code -> flag emoji ("jp" -> 🇯🇵).
const flagEmoji = code => (/^[a-z]{2}$/i.test(code || '')
    ? [...code.toUpperCase()].map(c => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join('')
    : null);

async function supabaseFlags(ids) {
    if (!ids.length) return {};
    const rows = await select('drivers', 'discord_id,country_code', { discord_id: `in.(${ids.join(',')})` }).catch(err => {
        console.error('❌ [Lineups] Flags not loaded:', err.message);
        return [];
    });
    return Object.fromEntries(rows.map(r => [r.discord_id, flagEmoji(r.country_code)]).filter(([, f]) => f));
}

// Full team names ("OneTime Nismo RS") for teams the message didn't name yet.
async function teamNames(shorts) {
    if (!shorts.length) return {};
    const list = `in.(${shorts.join(',')})`;
    const [rows, aliases] = await Promise.all([
        select('teams', 'name,short_name', { short_name: list }).catch(() => []),
        // A team under another short name (config "ASN" is teams "RSR"): the alias's name.
        select('team_aliases', 'alias,short_name', { short_name: list }).catch(() => [])
    ]);
    return Object.fromEntries([...aliases.map(a => [a.short_name, a.alias]), ...rows.map(r => [r.short_name, r.name])]);
}

async function renderLineup(lineup) {
    const config = readConfig();
    const all = lineup.teams.flatMap(t => [...t.owners, ...t.principals, ...t.drivers, ...t.reserves]).filter(p => p?.id);
    const flags = await supabaseFlags([...new Set(all.map(p => p.id))]);
    const short = t => config.team_roles[t.roleId]?.name;
    const names = await teamNames(lineup.teams.filter(t => !t.name && short(t)).map(short));
    const person = p => (p ? `${flags[p.id] || p.flag || WHITE_FLAG} ${p.id ? `<@${p.id}>` : p.text}` : VACANT);
    const list = ps => ps.map(person).join(' / ');
    const out = [`# ${lineup.title}`];
    lineup.teams.forEach((t, i) => {
        const name = t.name || (names[short(t)] ? `${names[short(t)]} [${short(t)}]` : `[${short(t) || '?'}]`);
        out.push('', `${NUMBERS[i] || `${i + 1}.`} ${t.flag ? `${t.flag} ` : ''}**${name}** | <@&${t.roleId}>`);
        out.push(`${t.owners.length > 1 ? 'Owners' : 'Owner'} - ${t.owners.length ? list(t.owners) : VACANT}`);
        if (t.principals.length) out.push(`Team Principal - ${list(t.principals)}`);
        out.push(`Drivers - ${list(t.drivers)}`);
        out.push(`Reserve - ${list(t.reserves)}`);
    });
    return out.join('\n');
}

// ---------------------------------------------------------------- Discord

async function channelOf(client, cat) {
    const id = readConfig().lineups?.[cat];
    return id ? client.channels.fetch(id).catch(() => null) : null;
}

/**
 * The order of the teams: last season's constructors' standings on the website
 * (A/B seasons: the previous half), teams that weren't in it at the end. A
 * league's first season has none: config leagues.<code>.order_from gives other
 * leagues' standings to use, one after the other ({ "S1": [["CL", "S23"],
 * ["JL", "S23B"]] }). Returns team role ids, or null if there are none or they
 * can't be loaded.
 */
const failing = new Set(); // leagues whose standings failed to load last time
async function teamOrder(cat, seasonKey) {
    const [, n, half] = seasonKey.match(/^S(\d+)([AB])?$/);
    const prev = half === 'B' ? `S${n}A` : `S${n - 1}${half ? 'B' : ''}`;
    const sources = readConfig().leagues?.[cat]?.order_from?.[seasonKey] || [[cat, prev]];
    const loaded = await Promise.all([
        Promise.all(sources.map(([league, label]) => webTeamStandings(league, label))).then(lists => lists.flat()),
        select('team_aliases', 'team_id,short_name', { short_name: 'not.is.null' })
    ]).then(res => {
        failing.delete(cat);
        return res;
    }, err => {
        // Retried every check: only the first failure of a streak is logged.
        if (!failing.has(cat)) console.error(`❌ [Lineups] ${cat}: ${sources.map(s => s.join(' ')).join(' + ')} standings not loaded (${err.message}); trying again every ${CHECK_MS / 60000} min.`);
        failing.add(cat);
        return null;
    });
    if (!loaded?.[0].length) return null;
    const [standings, aliases] = loaded;
    // A team can have another code in the standings (ASN / RSR): same team_id.
    const idsOf = name => aliases.filter(a => a.short_name === name).map(a => a.team_id);
    const rank = name => {
        const ids = idsOf(name);
        const exact = standings.indexOf(name);
        const i = exact >= 0 ? exact : standings.findIndex(s => idsOf(s).some(id => ids.includes(id)));
        return i < 0 ? Infinity : i;
    };
    const teams = Object.entries(readConfig().team_roles).filter(([, t]) => t.league === cat);
    return teams.map(([roleId, t], i) => ({ roleId, rank: rank(t.name), i }))
        .sort((a, b) => a.rank - b.rank || a.i - b.i)
        .map(t => t.roleId);
}

const emptyTeam = roleId => ({ roleId, flag: null, owners: [], principals: [], drivers: Array(MAIN_SEATS).fill(null), reserves: Array(RESERVE_SEATS).fill(null) });

// The teams are the league's ones in config team_roles, in the season's order.
function syncTeams(cat, lineup) {
    const config = readConfig();
    const ids = Object.entries(config.team_roles).filter(([, t]) => t.league === cat).map(([id]) => id);
    const order = lineup.order || [];
    const pos = id => (order.includes(id) ? order.indexOf(id) : order.length + ids.indexOf(id));
    lineup.teams = ids.map(id => lineup.teams.find(t => t.roleId === id) || emptyTeam(id)).sort((a, b) => pos(a.roleId) - pos(b.roleId));
}

// ---------------------------------------------------------------- change log

let clientRef = null; // for names in the log (set by startLineupLoop)
const ROLES = { owners: 'owner', principals: 'team principal', drivers: 'driver', reserves: 'reserve' };
const nameOf = id => clientRef?.users.cache.get(id)?.tag || id;
const snapshot = lineup => JSON.parse(JSON.stringify(lineup?.teams || []));

/** One console line per person who came into or left a place in the grid. */
function logChanges(cat, before, after, why) {
    const config = readConfig();
    const teamName = id => config.team_roles?.[id]?.name || id;
    for (const team of after) {
        const old = before.find(t => t.roleId === team.roleId) || {};
        for (const [key, label] of Object.entries(ROLES)) {
            const ids = list => new Set((list || []).filter(p => p?.id).map(p => p.id));
            const was = ids(old[key]), now = ids(team[key]);
            for (const id of now) if (!was.has(id)) console.log(`🪑 [Lineups] ${cat}: ${nameOf(id)} is now ${label} of ${teamName(team.roleId)} (${why}).`);
            for (const id of was) if (!now.has(id)) console.log(`🪑 [Lineups] ${cat}: ${nameOf(id)} is no longer ${label} of ${teamName(team.roleId)} (${why}).`);
        }
    }
}

// Whether someone is owner / principal of another team of the grid (and only drives here).
const staffElsewhere = (lineup, team, id) => lineup.teams.some(t => t !== team && [...t.owners, ...t.principals].some(p => p.id === id));

// Owners also from roles: holds the team role and the league manager role.
// `known`: the server's members, if already loaded.
async function syncOwners(client, cat, lineup, known = null) {
    syncTeams(cat, lineup);
    const config = readConfig();
    const managerRole = config.league_manager_roles?.[cat];
    const channel = await channelOf(client, cat);
    if (!channel || !managerRole) return;
    const members = known || await allMembers(channel.guild).catch(err => {
        console.error(`❌ [Lineups] ${cat}: members not loaded, owners left as they were:`, err.message);
        return null;
    });
    if (!members) return;
    for (const team of lineup.teams) {
        const holders = members.filter(m => m.roles.cache.has(team.roleId));
        const managers = holders.filter(m => m.roles.cache.has(managerRole));
        const staff = new Set([...team.owners, ...team.principals].map(p => p.id));
        team.owners = team.owners.filter(p => holders.has(p.id));
        team.principals = team.principals.filter(p => holders.has(p.id));
        // An owner of one team can be a driver or reserve of another: not an owner there.
        const seated = new Set([...team.drivers, ...team.reserves].filter(p => p?.id).map(p => p.id));
        for (const m of managers.values()) if (!staff.has(m.id) && !seated.has(m.id) && !staffElsewhere(lineup, team, m.id)) team.owners.push({ id: m.id, flag: null });
    }
}

// Rewrites the league's message from the stored grid.
// A league no longer in the config (CL, JL): its grid stays stored as it was.
const archived = cat => !readConfig().lineups?.[cat];

async function refreshMessage(client, cat) {
    const all = readAll();
    const lineup = all[cat];
    if (!lineup || archived(cat)) return;
    const before = snapshot(lineup);
    await syncOwners(client, cat, lineup);
    logChanges(cat, before, lineup.teams, 'team roles');
    writeAll({ ...readAll(), [cat]: lineup });
    const channel = await channelOf(client, cat);
    const message = channel && lineup.messageId && await channel.messages.fetch(lineup.messageId).catch(() => null);
    const text = await renderLineup(lineup);
    if (message) {
        if (messageText(message) !== text) await message.edit(payload(text));
    } else if (channel) {
        await postMessage(channel, cat, lineup, text);
    }
}

// The grid as a text display, so it can be longer than a plain message.
const payload = text => ({
    components: [new TextDisplayBuilder().setContent(text.slice(0, MAX_TEXT))],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
});

/** A lineup message's text (in its text display), or a plain message's content. */
const messageText = message => message.content || message.components?.[0]?.content || '';

async function postMessage(channel, cat, lineup, text) {
    const sent = await channel.send(payload(text));
    lineup.messageId = sent.id;
    writeAll({ ...readAll(), [cat]: lineup });
    // Editable with "Edit message" like a /message one.
    require('../messages/messageService').remember(sent.id, { guildId: channel.guildId, channelId: channel.id, by: channel.client.user.id, at: Date.now(), lineup: cat });
}

function teamOf(lineup, roleId) {
    let team = lineup.teams.find(t => t.roleId === roleId);
    if (!team) lineup.teams.push(team = emptyTeam(roleId));
    return team;
}

function removeDriver(lineup, userId) {
    let removed = false;
    for (const t of lineup.teams) {
        t.drivers = t.drivers.map(p => (p?.id === userId ? (removed = true, null) : p));
        t.reserves = t.reserves.map(p => (p?.id === userId ? (removed = true, null) : p));
    }
    return removed;
}

// ---------------------------------------------------------------- used by contracts / release

/**
 * Whether the team has a free seat of that kind, counting offers already
 * accepted and waiting for their 24 h. True for leagues without a grid.
 */
function hasFreeSeat(cat, teamRoleId, seatType, pendingUserIds = []) {
    const lineup = readAll()[cat];
    if (!lineup) return true;
    const team = lineup.teams.find(t => t.roleId === teamRoleId);
    const seats = seatType === 'reserve' ? (team?.reserves || []) : (team?.drivers || []);
    const max = seatType === 'reserve' ? RESERVE_SEATS : MAIN_SEATS;
    const taken = seats.filter(Boolean).length + pendingUserIds.filter(id => !seats.some(p => p?.id === id)).length;
    return taken < max;
}

async function signDriver(client, cat, teamRoleId, userId, seatType) {
    const all = readAll();
    const lineup = all[cat];
    if (!lineup || archived(cat)) return;
    const before = snapshot(lineup);
    removeDriver(lineup, userId);
    const team = teamOf(lineup, teamRoleId);
    const seats = seatType === 'reserve' ? team.reserves : team.drivers;
    const free = seats.indexOf(null);
    if (free >= 0) seats[free] = { id: userId, flag: null };
    else seats.push({ id: userId, flag: null }); // over the limit: shown, so a person fixes it
    logChanges(cat, before, lineup.teams, 'contract');
    writeAll({ ...all, [cat]: lineup });
    await refreshMessage(client, cat);
}

async function releaseDriver(client, cat, userId) {
    const all = readAll();
    const lineup = all[cat];
    const before = snapshot(lineup);
    if (!lineup || archived(cat) || !removeDriver(lineup, userId)) return;
    logChanges(cat, before, lineup.teams, 'released');
    writeAll({ ...all, [cat]: lineup });
    await refreshMessage(client, cat);
}

/**
 * Whether someone runs a team (owner / principal). With a grid, the grid
 * decides: an owner of one team who is a reserve of another only runs the
 * first. Without one (mobile leagues), the roles: team role + league manager role.
 */
function runsTeam(member, teamRoleId, cat, managerRoleId) {
    const team = readAll()[cat]?.teams.find(t => t.roleId === teamRoleId);
    if (team) {
        if ([...team.owners, ...team.principals].some(p => p.id === member.id)) return true;
        if ([...team.drivers, ...team.reserves].some(p => p?.id === member.id)) return false;
    }
    return Boolean(managerRoleId && member.roles.cache.has(managerRoleId) && member.roles.cache.has(teamRoleId));
}

/** Team role ids someone is owner / principal of in a league's grid. */
function staffTeams(cat, userId) {
    return (readAll()[cat]?.teams || []).filter(t => [...t.owners, ...t.principals].some(p => p.id === userId)).map(t => t.roleId);
}

/** The team role id someone drives (main or reserve) for in a league's grid, or null. */
function seatTeam(cat, userId) {
    return (readAll()[cat]?.teams || []).find(t => [...t.drivers, ...t.reserves].some(p => p?.id === userId))?.roleId || null;
}

// ---------------------------------------------------------------- "Edit message"

const lineupOfMessage = messageId => Object.entries(readAll()).find(([, l]) => l.messageId === messageId)?.[0] || null;

/** Checks an edited text; stores it if valid. Returns the error text, or null. */
function applyEdit(messageId, text, editedBy = null) {
    const cat = lineupOfMessage(messageId);
    if (!cat) return null;
    let parsed;
    try { parsed = parseLineup(text); } catch (err) { return err.message; }
    const all = readAll();
    logChanges(cat, snapshot(all[cat]), parsed.teams, editedBy ? `edited by ${editedBy}` : 'edited');
    all[cat] = { ...all[cat], title: parsed.title, teams: parsed.teams };
    writeAll(all);
    return null;
}

// ---------------------------------------------------------------- start / new season

// No grid stored (a league just added, or data/lineups.json lost): an empty one
// for the current season, teams from the config and owners from their roles;
// staff fill in the drivers with Edit message.
async function startLineup(client, cat) {
    const channel = await channelOf(client, cat);
    if (!channel) return console.warn(`⚠️ [Lineups] ${cat}: lineup channel not found.`);
    const season = currentSeason(cat, readConfig());
    const lineup = { season: season.key, title: season.title, teams: [], order: await teamOrder(cat, season.key) || [], messageId: null };
    writeAll({ ...readAll(), [cat]: lineup });
    await syncOwners(client, cat, lineup);
    await postMessage(channel, cat, lineup, await renderLineup(lineup));
    console.log(`✅ [Lineups] ${cat}: new grid posted for ${season.title}.`);
}

// Drivers whose contract came into force once the season had changed: they stay.
const signedSince = (cat, since) => new Set(Object.values(contractStore.allContracts())
    .filter(c => c.categoria === cat && c.granted && c.grantAt >= since).map(c => c.toUserId));

async function newSeason(client, cat, season) {
    const lineup = readAll()[cat];
    const channel = await channelOf(client, cat);
    if (!channel) return;
    const members = await allMembers(channel.guild); // fails: nothing is touched, tried again in 15 min
    await syncOwners(client, cat, lineup, members);
    let removed = 0;
    for (const team of lineup.teams) {
        const staff = new Set([...team.owners, ...team.principals].map(p => p.id));
        const drivers = members.filter(m => m.roles.cache.has(team.roleId) && !staff.has(m.id));
        for (const m of drivers.values()) {
            if (signedSince(cat, season.since).has(m.id)) continue;
            await m.roles.remove(team.roleId).then(() => removed++, err => console.error(`❌ [Lineups] ${m.user.tag}:`, err.message));
        }
    }
    const order = await teamOrder(cat, season.key) || lineup.order;
    // Seats read again: a contract may have come into force meanwhile.
    const stored = readAll()[cat].teams;
    const kept = signedSince(cat, season.since);
    const seats = (list, size) => {
        const stay = (list || []).filter(p => p?.id && kept.has(p.id));
        return [...stay, ...Array(Math.max(0, size - stay.length)).fill(null)];
    };
    for (const team of lineup.teams) {
        const now = stored.find(t => t.roleId === team.roleId);
        team.drivers = seats(now?.drivers, MAIN_SEATS);
        team.reserves = seats(now?.reserves, RESERVE_SEATS);
    }
    const next = { ...lineup, season: season.key, title: season.title, order, messageId: null };
    syncTeams(cat, next); // the teams were still in the old season's order
    writeAll({ ...readAll(), [cat]: next });
    await postMessage(channel, cat, next, await renderLineup(next));
    console.log(`🏁 [Lineups] ${cat}: ${season.title} posted, team role removed from ${removed} driver(s).`);
}

// "S1A" -> "S1": the league stopped splitting its seasons in halves. The same
// season under another name, not a new one: nobody loses their seat or roles.
const onlyRenamed = (stored, key) => /^S\d+A$/.test(stored || '') && stored.slice(0, -1) === key;

// Between seasons: the order follows last season's results as they're uploaded.
async function reorder(client, cat, season) {
    const order = await teamOrder(cat, season.key);
    const all = readAll();
    if (!order || !all[cat] || order.join() === (all[cat].order || []).join()) return;
    writeAll({ ...all, [cat]: { ...all[cat], order } });
    await refreshMessage(client, cat);
    console.log(`🔀 [Lineups] ${cat}: teams reordered by last season's standings.`);
}

// ---------------------------------------------------------------- mobile leagues

/** The mobile leagues' season change: drivers are free, team owners only stop driving. */
async function newMobileSeason(client, cat, season) {
    const config = readConfig();
    const channel = await client.channels.fetch(config.league_channels?.[cat]).catch(() => null);
    const manager = config.league_manager_roles?.[cat];
    if (!channel || !manager) throw new Error('contracts channel or team owner role not found');
    const teams = Object.entries(config.team_roles).filter(([, t]) => t.league === cat).map(([id]) => id);
    const seats = Object.values(config.seat_roles[cat]).filter(Boolean);
    const members = await allMembers(channel.guild);
    let free = 0, owners = 0;
    for (const m of members.values()) {
        // Only who drives (has a seat role): the rest of the team's staff stays.
        if (!seats.some(id => m.roles.cache.has(id)) || signedSince(cat, season.since).has(m.id)) continue;
        const owner = m.roles.cache.has(manager);
        const remove = [...(owner ? [] : teams), ...seats].filter(id => m.roles.cache.has(id));
        await m.roles.remove(remove).then(() => (owner ? owners++ : free++), err => console.error(`❌ [Lineups] ${m.user.tag}:`, err.message));
    }
    writeJson(seasonsFile, { ...readJson(seasonsFile), [cat]: season.key });
    console.log(`🏁 [Lineups] ${cat} ${season.key}: ${free} driver(s) free, ${owners} team owner(s) stopped driving and keep their team.`);
}

async function checkMobileSeason(client, cat, config, now = Date.now()) {
    const season = currentSeason(cat, config, now);
    const known = readJson(seasonsFile)[cat];
    if (known === season.key) return;
    const win = getWindow(cat, config, now);
    // Nothing stored (first time, or file lost): only right after a season, never mid-season.
    const justChanged = win.open === false && now - season.since < 3 * WEEK_MS;
    if (known || justChanged) return newMobileSeason(client, cat, season);
    writeJson(seasonsFile, { ...readJson(seasonsFile), [cat]: season.key });
}

const mobileLeagues = config => Object.keys(config.seat_roles || {}).filter(cat => !config.lineups?.[cat] && config.starters?.format?.[cat]);

function startLineupLoop(client) {
    clientRef = client;
    let first = true;
    let busy = false;
    const checkAll = async () => {
        const config = readConfig();
        for (const cat of lineupLeagues(config)) {
            try {
                const lineup = readAll()[cat];
                const season = currentSeason(cat, config);
                if (lineup?.teams && onlyRenamed(lineup.season, season.key)) {
                    console.log(`✏️ [Lineups] ${cat}: ${lineup.season} is now ${season.key}, grid kept.`);
                    lineup.season = season.key;
                    writeAll({ ...readAll(), [cat]: lineup });
                }
                if (!lineup?.teams) await startLineup(client, cat);
                else if (lineup.season !== season.key) await newSeason(client, cat, season);
                // On start: catch up with what changed while off. No message: the new grid couldn't be posted.
                else if (first || !lineup.messageId) await refreshMessage(client, cat);
                if (lineup?.season === season.key && !getWindow(cat, config).open) await reorder(client, cat, season);
            } catch (err) {
                console.error(`❌ [Lineups] ${cat}:`, err.message);
            }
        }
        for (const cat of mobileLeagues(config)) {
            await checkMobileSeason(client, cat, config).catch(err => console.error(`❌ [Lineups] ${cat} season change:`, err.message));
        }
        first = false;
    };
    const check = async () => {
        if (busy) return; // a season change still removing roles
        busy = true;
        await checkAll().catch(err => console.error('❌ [Lineups] Check failed:', err.message));
        busy = false;
    };
    check();
    setInterval(check, CHECK_MS);
}

module.exports = {
    startLineupLoop, hasFreeSeat, signDriver, releaseDriver, staffTeams, seatTeam, runsTeam,
    applyEdit, onlyRenamed, lineupOfMessage, refreshMessage, messageText, MAX_TEXT, currentSeason, parseLineup, renderLineup, teamOrder
};
