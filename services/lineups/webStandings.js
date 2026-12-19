/*
 * The constructors' standings as ur2desports.com shows them. The website reads
 * them from one Google Sheet per season; which sheet, and the columns, are in
 * its own script, so a new season is found as soon as the website has it.
 * (Supabase only has the races whose results were uploaded through Yuji.)
 */

const STORE_URL = 'https://ur2desports.com/build/ur2d-store.js';
const WEB_CODES = { CL: 'hl' }; // the website's code, when it isn't ours in lower case

// Wispbyte's network drops some requests ("fetch failed"): one more try before giving up.
async function getText(url, tries = 2) {
    const host = new URL(url).host;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status} from ${host}`);
        return await res.text();
    } catch (err) {
        if (tries > 1) return new Promise(r => setTimeout(r, 5000)).then(() => getText(url, tries - 1));
        const cause = err.cause?.code || err.cause?.message;
        throw err.message.includes(host) ? err : new Error(`${host}: ${err.message}${cause ? ` (${cause})` : ''}`);
    }
}

/** Where a season's standings are: { sheetId, tab, short, pts } (columns), or null if the website doesn't have it. */
function findSource(script, cat, label) {
    const code = WEB_CODES[cat] || cat.toLowerCase();
    const adapters = script.split('const UR2D_ADAPTERS = {')[1];
    if (!adapters) throw new Error('the website\'s script has changed');
    const league = adapters.split(/\n {2}(?=\w+: \{)/).find(part => part.trimStart().startsWith(`${code}: {`));
    const season = league?.split(/\{ number: /).slice(1).find(part => part.includes(`label: '${label}'`));
    const live = season?.split('liveSource: {')[1];
    const sheetId = live?.match(/sheetId: '([\w-]+)'/)?.[1];
    const cols = live?.match(/teamCols: \{([^}]*)\}/)?.[1];
    const short = cols?.match(/short: (\d+)/)?.[1], pts = cols?.match(/pts: (\d+)/)?.[1];
    if (!sheetId || !short || !pts) return null;
    return { sheetId, tab: live.match(/tab: '([^']+)'/)?.[1] || 'Leaderboard', short: +short, pts: +pts };
}

/** A Google Sheets "gviz" answer -> team codes, most points first. */
function readTeams(text, { short, pts }) {
    const { table } = JSON.parse(text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')));
    return table.rows.map(r => ({ name: r.c[short]?.v, pts: r.c[pts]?.v }))
        .filter(t => typeof t.name === 'string' && t.name.trim() && typeof t.pts === 'number')
        .sort((a, b) => b.pts - a.pts)
        .map(t => t.name.trim());
}

/** Team codes in championship order ("S26", "S23B"); [] if the website has no standings for that season. */
async function webTeamStandings(cat, label) {
    const source = findSource(await getText(STORE_URL), cat, label);
    if (!source) return [];
    return readTeams(await getText(`https://docs.google.com/spreadsheets/d/${source.sheetId}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(source.tab)}`), source);
}

module.exports = { webTeamStandings, findSource, readTeams };
