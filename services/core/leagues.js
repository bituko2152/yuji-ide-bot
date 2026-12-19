/*
 * The PC leagues and what each one has, in one place. The list is fixed
 * (slash command choices are built when the bot starts); the rest comes from
 * config leagues.<code>, so a league's rules change without touching the code:
 *   calendar.format "AB"  -> seasons split in A/B halves (rounds start again at 1)
 *   q2: true              -> qualifying in two parts (Q1 + Q2)
 *   tyre_rule: true       -> two compounds and one stop (/incidents)
 * CL and JL merged into EL: their old round names ("JLS23BR5") are still
 * understood by the reports and penalty points (penaltyStore, reportService).
 */

const PC_LEAGUES = ['UL', 'EL', 'AL'];

const leagueConfig = (code, config) => config.leagues?.[code] || {};
const hasDivisions = (code, config) => leagueConfig(code, config).calendar?.format === 'AB';
const hasQ2 = (code, config) => leagueConfig(code, config).q2 === true;
const hasTyreRule = (code, config) => leagueConfig(code, config).tyre_rule === true;

module.exports = { PC_LEAGUES, hasDivisions, hasQ2, hasTyreRule };
