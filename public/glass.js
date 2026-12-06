/**
 * The animated Pilk glass: Pepsi at the bottom, milk floating on top, a wavy
 * line where they meet and fizz rising through the Pepsi. Changing the ratio
 * quickly sloshes the drink; switching ingredients swirls it and fades the
 * colours across.
 *
 * Drawing uses a fixed 224×320 coordinate space scaled to the canvas size.
 * The loop pauses while the glass is off screen or the tab is hidden, and
 * with "reduce motion" on it draws still frames only.
 */
const W = 224;
const H = 320;
const TOP_X1 = 36;
const TOP_X2 = W - 36;
const TOP_Y = 24;
const BOT_X1 = 56;
const BOT_X2 = W - 56;
const BOT_Y = H - 24;
const LIQUID_TOP = 62;
const MAX_BUBBLES = 90;

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgba = ([r, g, b], a = 1) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function createPilkGlass(canvas, { onStatus } = {}) {
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const target = { share: 25, pepsi: hexToRgb('#2b170c'), milk: hexToRgb('#fbf7ee'), fizz: 1 };
  const shown = { share: 25, pepsi: [...target.pepsi], milk: [...target.milk] };
  const physics = { angle: 0, vel: 0, wave: 0, phase: 0, lastShare: 25, lastTime: performance.now(), bubbles: [] };

  let rim = '#8c919c';
  let frame = 0;
  let visible = true;
  let status = '';
  let first = true;

  function readTheme() {
    rim = getComputedStyle(canvas).getPropertyValue('--glass-rim').trim() || rim;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const { width } = canvas.getBoundingClientRect();
    const px = Math.round((width || W / 2) * dpr);
    if (canvas.width !== px) {
      canvas.width = px;
      canvas.height = Math.round((px * H) / W);
    }
  }

  function setStatus(text) {
    if (text === status) return;
    status = text;
    onStatus?.(text);
  }

  function spawnBubble(agitated) {
    if (physics.bubbles.length > MAX_BUBBLES) return;
    physics.bubbles.push({
      x: 0.18 + Math.random() * 0.64,
      y: 0.88 + Math.random() * 0.08,
      r: 1.1 + Math.random() * (agitated ? 2.4 : 1.7),
      vy: (0.003 + Math.random() * 0.004) * target.fizz * (agitated ? 1.7 : 1),
      wobble: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.45,
    });
  }

  /** Faster changes give a bigger slosh and a burst of fizz. */
  function slosh(newShare) {
    const now = performance.now();
    const dt = Math.max(8, now - physics.lastTime);
    const delta = newShare - physics.lastShare;
    const velocity = (delta / dt) * 16; // per 60fps frame
    physics.vel += clamp(velocity * 0.045, -0.22, 0.22);
    physics.wave = Math.min(1.6, physics.wave + Math.abs(velocity) * 0.14);
    const extra = Math.min(8, Math.floor(Math.abs(delta) * 0.6));
    for (let i = 0; i < extra; i++) spawnBubble(true);
    physics.lastShare = newShare;
    physics.lastTime = now;
  }

  function step() {
    shown.share += (target.share - shown.share) * 0.16;
    for (const key of ['pepsi', 'milk']) {
      for (let i = 0; i < 3; i++) shown[key][i] += (target[key][i] - shown[key][i]) * 0.12;
    }
    physics.vel = (physics.vel - 0.08 * physics.angle) * 0.9;
    physics.angle += physics.vel;
    physics.wave *= 0.94;
    physics.phase += 0.08 + physics.wave * 0.07;
  }

  function settle() {
    shown.share = target.share;
    shown.pepsi = [...target.pepsi];
    shown.milk = [...target.milk];
    physics.angle = physics.vel = physics.wave = 0;
    physics.bubbles.length = 0;
  }

  function glassPath() {
    ctx.beginPath();
    ctx.moveTo(TOP_X1, TOP_Y);
    ctx.lineTo(BOT_X1, BOT_Y - 8);
    ctx.quadraticCurveTo(BOT_X1, BOT_Y, BOT_X1 + 10, BOT_Y);
    ctx.lineTo(BOT_X2 - 10, BOT_Y);
    ctx.quadraticCurveTo(BOT_X2, BOT_Y, BOT_X2, BOT_Y - 8);
    ctx.lineTo(TOP_X2, TOP_Y);
    ctx.closePath();
  }

  function draw(still) {
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const sepY = LIQUID_TOP + (BOT_Y - LIQUID_TOP) * (shown.share / 100);
    const tilt = Math.sin(physics.angle) * 28;
    const amp = still ? 1.2 : 2.2 + physics.wave * 11;
    const phase = physics.phase;
    const surfaceY = (x) => {
      const n = (x - W / 2) / (W / 2);
      return LIQUID_TOP + n * tilt + Math.sin(x * 0.04 - phase * 1.1) * amp + Math.cos(x * 0.075 + phase) * amp * 0.4;
    };
    const boundaryY = (x) => {
      const n = (x - W / 2) / (W / 2);
      return sepY + n * tilt * 0.85 + Math.sin(x * 0.045 + phase) * amp + Math.cos(x * 0.08 - phase * 1.3) * amp * 0.45;
    };
    const trace = (fn, from = 0, to = W) => {
      const dir = from < to ? 6 : -6;
      for (let x = from; dir > 0 ? x <= to : x >= to; x += dir) ctx.lineTo(x, fn(x));
    };

    ctx.save();
    glassPath();
    ctx.clip();

    // Pepsi, from the bottom up to the boundary.
    ctx.beginPath();
    ctx.moveTo(0, H);
    trace(boundaryY);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = rgba(shown.pepsi);
    ctx.fill();

    // Milk, from the surface down to the boundary.
    ctx.beginPath();
    ctx.moveTo(0, surfaceY(0));
    trace(surfaceY);
    trace(boundaryY, W, 0);
    ctx.closePath();
    ctx.fillStyle = rgba(shown.milk);
    ctx.fill();

    // Caramel ribbon where they mix; fades out when either layer is nearly empty.
    const ribbon = clamp(Math.min(shown.share, 100 - shown.share) / 6, 0, 1);
    if (ribbon > 0) {
      ctx.beginPath();
      ctx.moveTo(0, boundaryY(0));
      trace(boundaryY);
      ctx.strokeStyle = `rgba(201, 159, 120, ${0.72 * ribbon})`;
      ctx.lineWidth = 4 + physics.wave * 5;
      ctx.stroke();
    }

    // Meniscus highlight.
    ctx.beginPath();
    ctx.moveTo(0, surfaceY(0));
    trace(surfaceY);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Fizz rises through the Pepsi; there's less of it the less Pepsi there is.
    if (!still) {
      const pepsiShare = 1 - shown.share / 100;
      const agitated = physics.wave > 0.08;
      if (Math.random() < (0.25 * target.fizz + physics.wave * 0.35) * pepsiShare) spawnBubble(agitated);
      for (let i = physics.bubbles.length - 1; i >= 0; i--) {
        const b = physics.bubbles[i];
        b.y -= b.vy;
        b.wobble += 0.1;
        const bx = b.x * W + Math.sin(b.wobble) * (1.5 + physics.wave * 3);
        const by = b.y * H;
        if (by < LIQUID_TOP + 4) {
          physics.bubbles.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(bx, by, b.r, 0, Math.PI * 2);
        ctx.fillStyle = by > sepY ? `rgba(244, 237, 228, ${b.alpha})` : `rgba(255, 255, 255, ${b.alpha * 0.75})`;
        ctx.fill();
      }
    }
    ctx.restore();

    // Rim and a soft reflection down the left wall.
    glassPath();
    ctx.strokeStyle = rim;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(TOP_X1 + 12, TOP_Y + 14);
    ctx.lineTo(BOT_X1 + 10, BOT_Y - 18);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  function loop() {
    frame = 0;
    step();
    draw(false);
    const sloshing = physics.wave > 0.08 || Math.abs(physics.angle) > 0.015;
    setStatus(sloshing ? 'Sloshing!' : 'Fizz steady');
    schedule();
  }

  function schedule() {
    if (frame || !visible || document.hidden || reduceMotion.matches) return;
    frame = requestAnimationFrame(loop);
  }

  function redraw() {
    resize();
    if (reduceMotion.matches) {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      settle();
      draw(true);
      setStatus('Still');
    } else {
      schedule();
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }).observe(canvas);
  new ResizeObserver(redraw).observe(canvas);
  document.addEventListener('visibilitychange', schedule);
  reduceMotion.addEventListener('change', redraw);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    readTheme();
    redraw();
  });

  readTheme();
  for (let i = 0; i < 16; i++) spawnBubble(false);

  return {
    /** Update the drink. `swirl` sloshes it as if the ingredients were swapped. */
    set({ milkShare, pepsiColor, milkColor, fizz }, { swirl = false } = {}) {
      if (pepsiColor) target.pepsi = hexToRgb(pepsiColor);
      if (milkColor) target.milk = hexToRgb(milkColor);
      if (fizz) target.fizz = fizz;
      if (Number.isFinite(milkShare)) {
        const share = clamp(milkShare, 0, 100);
        if (share !== target.share) slosh(share);
        target.share = share;
      }
      if (first) {
        // Start full and calm rather than sloshing in from the defaults.
        first = false;
        shown.share = physics.lastShare = target.share;
        shown.pepsi = [...target.pepsi];
        shown.milk = [...target.milk];
        physics.vel = physics.wave = 0;
      } else if (swirl) {
        // A quick nudge past the current level, like the drink being swapped out.
        slosh(target.share + (Math.random() < 0.5 ? -3 : 3));
        physics.lastShare = target.share;
      }
      redraw();
    },
  };
}
