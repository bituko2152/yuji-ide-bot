const test = require('node:test');
const assert = require('node:assert');
const { findSource, readTeams } = require('../services/lineups/webStandings');

const season = (label, id, cols) => `    { number: 1, suffix: null, label: '${label}', snapshot: null,
      liveSource: {
        sheetId: '${id}',
        tab: 'Leaderboard',
        teamCols: { ${cols} },
      } },`;
const script = `const X = {
  ul: { a: 1 } };
const UR2D_ADAPTERS = {
  ul: {
    source: { sheetId: 'general' },
    seasons: [
${season('S26', 'ul26', 'pos: 69, short: 72, pts: 73')}
    { number: 25, suffix: null, label: 'S25', snapshot: null }]
  },
  hl: {
    seasons: [
${season('S26', 'cl26', 'short: 1, pts: 2')}]
  },
};`;

test('a season\'s sheet is found in its own league', () => {
    assert.deepStrictEqual(findSource(script, 'UL', 'S26'), { sheetId: 'ul26', tab: 'Leaderboard', short: 72, pts: 73 });
    assert.strictEqual(findSource(script, 'CL', 'S26').sheetId, 'cl26');
});

test('a season without standings gives null, a changed script throws', () => {
    assert.strictEqual(findSource(script, 'UL', 'S25'), null);
    assert.strictEqual(findSource(script, 'UL', 'S27'), null);
    assert.strictEqual(findSource(script, 'JL', 'S26'), null);
    assert.throws(() => findSource('', 'UL', 'S26'));
});

test('teams come out by points, headers and empty rows left out', () => {
    const rows = [['Team', null], ['AAA', 58.5], null, [' BBB ', 372], ['CCC', 101]].map(r => ({ c: (r || [null, null]).map(v => (v === null ? null : { v })) }));
    const text = `/*O_o*/\ngoogle.visualization.Query.setResponse(${JSON.stringify({ table: { rows } })});`;
    assert.deepStrictEqual(readTeams(text, { short: 0, pts: 1 }), ['BBB', 'CCC', 'AAA']);
});
