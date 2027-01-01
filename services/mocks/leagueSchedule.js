/*
 * Reads a league's calendar from its schedule channel (the newest message
 * with rounds), e.g.
 *   > 3. 🇳🇱 ⛈️ [Assen](https://steamcommunity.com/sharedfiles/filedetails/?id=3663935043) (ManBearGoat) - Dutch Grand Prix: 18th of October (52 Laps)
 *   > 5. 🇧🇪 🌧️ [Belgium](https://www.youtube.com/...) (Base Game "Belgium") - Belgian Grand Prix: 1st of November (64 Laps)
 * and returns the round raced on a given Sunday: track (Workshop id, or the
 * base-game track key) and laps.
 */

// Weather emoji in the calendar -> rain chance (%).
const RAIN = [['⛈', 50], ['🌧', 25], ['🌦', 10], ['☀', 0]];

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const DATE = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.map(m => m.slice(0, 3)).join('|')})[a-z]*`, 'i');

// The calendar has no year: the one that puts the round closest to the day it
// was posted (January's calendar is posted in December).
function roundDate(month, day, posted) {
    const year = posted.getUTCFullYear();
    return [year - 1, year, year + 1].map(y => new Date(Date.UTC(y, month, day)))
        .reduce((best, d) => (Math.abs(d - posted) < Math.abs(best - posted) ? d : best));
}

function parseRounds(text, posted) {
    const rounds = [];
    for (const line of text.split('\n')) {
        // "(39 Laps)", "(10 & 26 Laps)", "(9 lap Sprint & 22 Lap Feature)"; "(TBA Laps)" isn't ready yet.
        const laps = line.match(/\(([^()]*\blaps?\b[^()]*)\)/i)?.[1].match(/\d+/g);
        const date = line.match(DATE);
        if (!laps || !date) continue;
        const month = MONTHS.findIndex(m => m.startsWith(date[2].toLowerCase().slice(0, 3)));
        const name = line.match(/\[([^\]]+)\]/)?.[1]?.trim() || null;
        const workshop = line.match(/filedetails\/\?id=(\d+)/)?.[1] || null;
        const base = line.match(/Base Game "([^"]+)"/i)?.[1] || null;
        const track = workshop || (base ? base.toLowerCase().replace(/\s+/g, '_') : null);
        if (!track) continue;
        // Sprint & feature: the longer one.
        const lapCount = Math.max(...laps.map(Number));
        const rain = RAIN.find(([e]) => line.includes(e))?.[1] ?? 0;
        rounds.push({ name, track, laps: lapCount, rain, date: roundDate(month, Number(date[1]), posted) });
    }
    return rounds;
}

// The Sunday that ends the week (Monday-Sunday) of a date.
function sundayOf(d) {
    const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    s.setUTCDate(s.getUTCDate() + (7 - s.getUTCDay()) % 7);
    return s;
}

/**
 * The two newest calendars of a schedule channel (part of the next season is
 * sometimes posted before the current one ends), newest first; null if the
 * channel can't be read.
 */
async function readCalendars(client, channelId) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    const messages = await channel?.messages.fetch({ limit: 10 }).catch(() => null);
    if (!messages) return null;
    return [...messages.values()].sort((a, b) => b.createdTimestamp - a.createdTimestamp)
        .map(m => parseRounds(m.content || '', new Date(m.createdTimestamp)))
        .filter(r => r.length >= 1).slice(0, 2);
}

/**
 * The league round raced this week (on the Sunday of `now`'s week), or null
 * (break week, no calendar).
 */
async function roundThisWeek(client, channelId, now = new Date()) {
    const sunday = sundayOf(now).getTime();
    for (const rounds of await readCalendars(client, channelId) || []) {
        const round = rounds.find(r => r.date.getTime() === sunday);
        if (round) return round;
    }
    return null;
}

module.exports = { roundThisWeek, readCalendars, parseRounds, sundayOf };
