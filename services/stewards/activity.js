/*
 * How active each mobile steward is: the share of closed votes (reports and
 * appeals) they voted in. A steward is counted from their first vote, and not
 * in votes about a report they're part of (reported, reported by, appealed).
 * Pure: the data comes in, so it can be tested.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Every closed vote: { at, season, votes, involved }. */
function closedPolls(reports) {
    const polls = [];
    for (const r of Object.values(reports)) {
        if (typeof r.createdAt !== 'number') continue; // points from before the bot: never voted
        const involved = [r.culpritId, r.reporterId];
        if (r.status !== 'voting') polls.push({ at: r.createdAt, season: r.season, votes: r.votes || {}, involved });
        if (r.appeal && r.appeal.status !== 'voting') {
            polls.push({ at: r.appeal.at || r.createdAt, season: r.season, votes: r.appeal.votes || {}, involved: [...involved, r.appeal.by] });
        }
    }
    return polls;
}

/**
 * One row per steward, least active first: { id, voted, total, pct, since }.
 * `period`: { days, now } or { season }. `since` (ms): their first vote, when
 * it came over a day after the period started (null otherwise). pct is null with no votes to count.
 */
function stewardActivity(reports, stewardIds, period) {
    const all = closedPolls(reports);
    const inPeriod = period.season != null
        ? all.filter(p => p.season === period.season)
        : all.filter(p => p.at >= period.now - period.days * DAY_MS);
    const start = Math.min(...inPeriod.map(p => p.at));
    const rows = stewardIds.map(id => {
        const first = Math.min(...all.filter(p => p.votes[id]).map(p => p.at));
        const counted = inPeriod.filter(p => !p.involved.includes(id) && (first === Infinity || p.at >= first));
        const voted = counted.filter(p => p.votes[id]).length;
        return { id, voted, total: counted.length, pct: counted.length ? Math.round(voted / counted.length * 100) : null, since: first !== Infinity && first > start + DAY_MS ? first : null };
    });
    return rows.sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || a.voted - b.voted);
}

/** Old seasons' reports and appeal counts to delete: older than the season before `season`, none still voted. */
function staleData(all, season) {
    const old = s => typeof s === 'number' && s < season - 1;
    const reports = Object.entries(all.reports || {})
        .filter(([, r]) => old(r.season) && r.status !== 'voting' && r.appeal?.status !== 'voting')
        .map(([id]) => id);
    const appeals = Object.keys(all.appeals || {}).filter(s => old(Number(s)));
    return { reports, appeals };
}

module.exports = { stewardActivity, closedPolls, staleData };
