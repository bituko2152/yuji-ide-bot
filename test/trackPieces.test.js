const test = require('node:test');
const assert = require('node:assert');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { joinPieces } = require('../services/replay/assets');

const COLORS = { left: '#ff0000', right: '#00ff00', 3: '#0000ff', 4: '#ffff00', 5: '#ff00ff', 6: '#00ffff' };
const SIZES = { left: [20, 20], right: [20, 20], 3: [20, 10], 4: [20, 10], 5: [20, 20], 6: [20, 10] };

async function join(names, sizes = SIZES) {
    const buffers = {};
    for (const n of names) {
        const c = createCanvas(...sizes[n]), g = c.getContext('2d');
        g.fillStyle = COLORS[n];
        g.fillRect(0, 0, ...sizes[n]);
        buffers[n] = await c.encode('png');
    }
    const img = await loadImage(await joinPieces(buffers));
    const c = createCanvas(img.width, img.height), g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const at = (x, y) => '#' + [...g.getImageData(x, y, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('');
    return { w: img.width, h: img.height, at };
}

test('joinPieces puts the six pieces of a big track in place', async () => {
    const t = await join(['left', 'right', '3', '4', '5', '6']);
    assert.deepStrictEqual([t.w, t.h], [60, 30]);
    assert.deepStrictEqual([t.at(5, 5), t.at(25, 5), t.at(45, 5)], [COLORS.left, COLORS.right, COLORS[5]]);
    assert.deepStrictEqual([t.at(5, 25), t.at(25, 25), t.at(45, 25)], [COLORS[3], COLORS[4], COLORS[6]]);
});

test('joinPieces takes tracks of one and two pieces', async () => {
    const one = await join(['left']), two = await join(['left', 'right']);
    assert.deepStrictEqual([one.w, one.h, two.w, two.h], [20, 20, 40, 20]);
});

test('joinPieces leaves out bottom pieces that are not as wide as the top ones', async () => {
    const t = await join(['left', 'right', '3', '4'], { ...SIZES, 4: [26, 10] });
    assert.deepStrictEqual([t.w, t.h], [40, 20]);
});
