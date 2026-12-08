const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { draw } = require('../contracts/contractCard');

/*
 * The "new livery" banner posted in a league's media channel: same family as the
 * contract card (team color, dot grid, chevrons, cut corner), with the car as the star.
 */

const { W, NOTCH, FONT, loadFonts, image, shade, brightness, fit, contain } = draw;
const H = 480;
const PAD = 48;
const COL = 420; // width of the left column (the team logo)

// Only for a team with no logo: its name on one line at up to 64 px, or on two balanced lines if it'd be under 54 px.
function nameLines(ctx, text, width) {
    const one = fit(ctx, text, width, 64, 20);
    const words = text.split(/\s+/);
    if (one >= 54 || words.length < 2) return { lines: [text], size: one };
    let best = null;
    for (let i = 1; i < words.length; i++) {
        const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
        const size = Math.min(...lines.map(l => fit(ctx, l, width, 56, 20)));
        if (!best || size > best.size) best = { lines, size };
    }
    return best.size > one ? best : { lines: [text], size: one };
}

/**
 * card: { league, season ("S26"), leagueLogoUrl, teamName, logoUrl, color, special, round, car (PNG buffer) }
 * Returns a PNG buffer.
 */
async function renderLiveryCard(card) {
    loadFonts();
    const color = card.color || '#2b2d31';
    const light = brightness(color) > 0.62; // pale teams: dark background, so white text still reads
    const base = light ? '#1b1c20' : color;
    const accent = shade(light ? '#d0d0d0' : color, 1.55);
    const [leagueLogo, teamLogo, car] = await Promise.all([
        image(card.leagueLogoUrl), image(card.logoUrl), loadImage(card.car)
    ]);

    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, 10);
    ctx.save();
    ctx.clip();

    // Lighter in the middle, behind the car.
    const bg = ctx.createRadialGradient(W * 0.66, H * 0.5, 40, W * 0.66, H * 0.5, W * 0.7);
    bg.addColorStop(0, shade(base, 0.95));
    bg.addColorStop(1, shade(base, 0.3));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let y = 24; y < H - 90; y += 12) for (let x = 470; x < W - 30; x += 12) ctx.fillRect(x, y, 2, 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 12;
    for (let row = 0; row < 2; row++) {
        ctx.beginPath();
        for (let x = -40, i = 0; x < W + 40; x += 44, i++) ctx[i ? 'lineTo' : 'moveTo'](x, H - 52 + row * 34 + (i % 2 ? -18 : 0));
        ctx.stroke();
    }

    // Header: league logo and "UL · S26" on the left, the livery kind on the right, a rule below.
    ctx.textBaseline = 'middle';
    let hx = PAD;
    if (leagueLogo) { contain(ctx, leagueLogo, PAD, 30, 104, 58); hx = PAD + 124; }
    ctx.font = `38px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${card.league}  ·  ${card.season}`, hx, 60);
    const kind = card.special ? `SPECIAL LIVERY  ·  ROUND ${card.round}` : 'MAIN LIVERY';
    ctx.font = `26px ${FONT}`;
    const kw = ctx.measureText(kind).width + 40;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.roundRect(W - PAD - kw, 38, kw, 46, 23);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.fillText(kind, W - PAD - kw / 2, 62);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(PAD, 108, W - PAD * 2, 2);

    // The car: the game's pixel art, scaled by a whole number so it stays sharp.
    const box = { x: 520, y: 124, w: W - 520 - 40, h: H - 124 - 36 };
    const k = Math.max(1, Math.floor(Math.min(box.w / car.width, box.h / car.height)));
    const cw = car.width * k, ch = car.height * k;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.imageSmoothingEnabled = false;
    if (k === 1) contain(ctx, car, box.x, box.y, box.w, box.h); // a big picture: just fit it
    else ctx.drawImage(car, Math.round(box.x + (box.w - cw) / 2), Math.round(box.y + (box.h - ch) / 2), cw, ch);
    ctx.restore();

    // Left column: the team logo, as big as fits. A team with no logo gets its name instead.
    const col = { x: PAD, y: 136, w: COL, h: H - 136 - 52 };
    if (teamLogo) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        contain(ctx, teamLogo, col.x, col.y, col.w, col.h);
        ctx.restore();
    } else {
        const name = nameLines(ctx, card.teamName.toUpperCase(), col.w);
        ctx.font = `${name.size}px ${FONT}`;
        ctx.fillStyle = '#ffffff';
        const top = col.y + (col.h - name.lines.length * name.size * 1.08) / 2;
        name.lines.forEach((l, i) => ctx.fillText(l, col.x, top + name.size * (0.54 + i * 1.08)));
    }

    ctx.restore();
    // The cut corner, bottom right.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(W, H - NOTCH);
    ctx.lineTo(W, H);
    ctx.lineTo(W - NOTCH, H);
    ctx.closePath();
    ctx.fill();

    return canvas.encode('png');
}

module.exports = { renderLiveryCard };
