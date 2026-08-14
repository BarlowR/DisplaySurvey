/* =====================================================================
   scenario-tools.js — authoring aids for ring-display scenarios
   Node only. Not shipped to the browser. `node scenario-tools.js` for a demo.

   Two jobs:
     1. solve()/find() — inverse geometry. You say where you want the CPA
        marker to sit and how tight the pass should be; it hands back an
        intruder start position, heading and speed. Hand-picking start
        vectors does NOT work: it is very easy to accidentally pin the CPA
        bearing to the nose, which makes the two-marker display meaningless.
        That bug shipped once already.
     2. trace() — run a scenario and print what the ring shows over time.
        Use it to confirm a new scenario actually exercises the states you
        think it does before adding it.
   ===================================================================== */

const D = Math.PI / 180;
const w = d => ((d % 360) + 360) % 360;

const V   = (x, y) => ({ x, y });
const add = (a, b) => V(a.x + b.x, a.y + b.y);
const sub = (a, b) => V(a.x - b.x, a.y - b.y);
const mul = (a, k) => V(a.x * k, a.y * k);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const len = a => Math.hypot(a.x, a.y);
const hv  = (deg, spd) => V(Math.sin(deg * D) * spd, Math.cos(deg * D) * spd);

/* Units throughout: nautical miles, knots, hours. Turn rates in deg/min.
   +y is north, +x is east. Ownship starts at the origin on heading 000.   */

// ---------------------------------------------------------------- kinematics

/** One leg of constant-rate turn. dt in hours. */
function stepLeg(p, hdg, spd, turn, dt) {
  if (!turn) return add(p, mul(hv(hdg, spd), dt));
  const wr = turn * 60 * D, h = hdg * D;          // rad/hour
  return V(p.x + (spd / wr) * (Math.cos(h) - Math.cos(h + wr * dt)),
           p.y + (spd / wr) * (Math.sin(h + wr * dt) - Math.sin(h)));
}

/** Position and heading of an intruder at elapsed time t (hours).
    legs: [{turn: deg/min, dur: min}, ...]. The last leg runs forever. */
function intrAt(i, t) {
  let p = i.p, hdg = i.hdg, rem = t;
  const legs = i.legs && i.legs.length ? i.legs : [{ turn: i.turn || 0 }];
  for (let k = 0; k < legs.length; k++) {
    const L = legs[k], turn = L.turn || 0;
    const span = (k === legs.length - 1 || L.dur == null) ? Infinity : L.dur / 60;
    const dt = Math.min(rem, span);
    p = stepLeg(p, hdg, i.spd, turn, dt);
    hdg += turn * dt * 60;
    rem -= dt;
    if (rem <= 1e-12) break;
  }
  return { p, hdg: w(hdg) };
}

/** Closest point of approach assuming both aircraft hold current velocity. */
function cpa(oP, oV, iP, iV) {
  const R = sub(iP, oP), U = sub(iV, oV), u2 = dot(U, U);
  if (u2 < 1e-9) return { t: Infinity, d: len(R), diverging: false };
  const t = -dot(R, U) / u2;
  if (t <= 0) return { t, d: len(R), diverging: true };
  return { t, d: len(add(R, mul(U, t))), diverging: false };
}

// ------------------------------------------------------------ inverse solver

/**
 * Given a desired encounter, return the intruder states that produce it.
 * @param Bc    relative bearing of the CPA point, degrees (this is where the
 *              flashing colour LED will sit — keep it well off 000)
 * @param Dc    CPA distance, nmi
 * @param Tmin  time to CPA at t=0, minutes
 * @param So    ownship speed, kt
 * @param Si    intruder speed, kt
 * @returns array of 0, 1 or 2 solutions (two headings can give the same CPA)
 */
function solve(Bc, Dc, Tmin, So, Si) {
  const T = Tmin / 60, out = [];
  const Rc = V(Dc * Math.sin(Bc * D), Dc * Math.cos(Bc * D));
  const p  = V(Math.cos(Bc * D), -Math.sin(Bc * D));      // perpendicular to Rc
  const disc = So * So * Math.sin(Bc * D) ** 2 - So * So + Si * Si;
  if (disc < 0) return out;                               // intruder too slow
  for (const sign of [1, -1]) {
    const s = So * Math.sin(Bc * D) + sign * Math.sqrt(disc);
    const U  = mul(p, s);
    const R0 = sub(Rc, mul(U, T));
    const iv = V(U.x, U.y + So);
    out.push({
      p: R0,
      rng: len(R0),
      B0: w(Math.atan2(R0.x, R0.y) / D),                  // start rel bearing
      hdg: w(Math.atan2(iv.x, iv.y) / D),
      spd: Si,
      closure: Math.abs(s)
    });
  }
  return out;
}

/**
 * Sweep CPA bearings to find the solution whose START bearing lands nearest
 * wantB0. Use when you care where the traffic first appears on the ring
 * (e.g. "head-on" = wantB0 0, "from astern" = 180).
 */
function find(wantB0, Dc, Tmin, Si, So = 27, filter = () => true) {
  let best = null;
  for (let Bc = 0; Bc < 360; Bc += 1) {
    for (const r of solve(Bc, Dc, Tmin, So, Si)) {
      if (!filter(r)) continue;
      const e = Math.abs(((r.B0 - wantB0 + 540) % 360) - 180);
      if (!best || e < best.err) best = { err: e, Bc, ...r };
    }
  }
  return best;
}

// ------------------------------------------------------------------- tracing

const DEFAULTS = {
  redUnderNmi: 2.0, amberUnderNmi: 5.0, divergingProxNmi: 5.0,
  alertHorizonMin: 10.0, fastFlashUnderMin: 1.0,
  rangeRedNmi: 1.0, rangeAmberNmi: 3.0, rangeCyanNmi: 6.0
};

/** What one target shows at one instant. Mirrors the viewer's logic. */
function stateOf(own, intr, mode, cfg) {
  const R = sub(intr.p, own.p), range = len(R);
  const nowB = w(Math.atan2(R.x, R.y) / D - own.hdg);
  if (mode === 'range') {
    const band = range < cfg.rangeRedNmi   ? 'red'
               : range < cfg.rangeAmberNmi ? 'amber'
               : range < cfg.rangeCyanNmi  ? 'cyan' : 'dark';
    return { band, flash: band === 'dark' ? 'off' : 'solid', range, nowB,
             cpaB: null, tCpa: null, dCpa: range };
  }
  const k = cpa(own.p, own.v, intr.p, intr.v);
  let band = 'dark', flash = 'off', cpaB = null;
  if (k.diverging) {
    if (range <= cfg.divergingProxNmi) { band = 'cyan'; flash = 'solid'; cpaB = nowB; }
  } else if (k.t * 60 <= cfg.alertHorizonMin) {
    if (k.d < cfg.redUnderNmi) band = 'red';
    else if (k.d < cfg.amberUnderNmi) band = 'amber';
    if (band !== 'dark') {
      flash = k.t * 60 < cfg.fastFlashUnderMin ? 'fast' : 'slow';
      const oc = add(own.p, mul(own.v, k.t)), ic = add(intr.p, mul(intr.v, k.t));
      cpaB = w(Math.atan2(sub(ic, oc).x, sub(ic, oc).y) / D - own.hdg);
    }
  }
  return { band, flash, range, nowB, cpaB,
           tCpa: k.diverging ? null : k.t * 60, dCpa: k.d };
}

const RANK = { dark: 0, cyan: 1, amber: 2, red: 3 };

/**
 * Run a scenario and return per-target and composite sequences.
 * @param scenario {own:{spd}, intrs:[...], dur} — same shape as the viewer's,
 *                 or pass {intr:{...}} for a single target.
 */
function trace(scenario, { samples = 12, mode = 'cpa', cfg = DEFAULTS } = {}) {
  const ownSpd = (scenario.own && scenario.own.spd) || 27;
  const oV = hv(0, ownSpd);
  const intrs = scenario.intrs || [scenario.intr];
  const rows = intrs.map(() => []);
  const minRange = intrs.map(() => Infinity);
  const composite = [];

  for (let k = 0; k <= samples; k++) {
    const m = scenario.dur * k / samples, t = m / 60;
    const own = { p: mul(oV, t), hdg: 0, v: oV };
    let worst = 'dark';
    intrs.forEach((i, j) => {
      const q = intrAt(i, t);
      const it = { ...i, p: q.p, hdg: q.hdg, v: hv(q.hdg, i.spd) };
      const st = stateOf(own, it, mode, cfg);
      minRange[j] = Math.min(minRange[j], st.range);
      rows[j].push(st);
      if (RANK[st.band] > RANK[worst]) worst = st.band;
    });
    composite.push(worst);
  }
  return { rows, composite, minRange, intrs };
}

const GLYPH = { dark: '.', cyan: 'c', amber: 'a', red: 'R' };
const seq = arr => arr.map(x => GLYPH[x.band || x]).join('');

/** Print a scenario's behaviour in both modes. */
function report(label, scenario) {
  console.log('\n' + label);
  for (const mode of ['cpa', 'range']) {
    const r = trace(scenario, { mode });
    r.rows.forEach((row, j) => {
      console.log(`  ${mode.padEnd(5)} T${j + 1}  min ${r.minRange[j].toFixed(2)} nm  ` +
                  `[${seq(row)}]  brg ${row.map(s => Math.round(s.nowB)).join(',')}`);
    });
    if (r.rows.length > 1) console.log(`  ${mode.padEnd(5)} ALL       ` +
                  `            [${seq(r.composite)}]`);
  }
}

module.exports = { V, hv, add, sub, mul, len, w, D,
                   stepLeg, intrAt, cpa, solve, find, trace, stateOf,
                   report, seq, DEFAULTS };

// ------------------------------------------------------------------- demo
if (require.main === module) {
  console.log('Inverse solve: head-on light single, 0.30 nmi CPA in 2 min');
  console.log(' ', find(0, 0.30, 2.0, 110));

  report('Scenario 4 (head-on light single)', {
    own: { spd: 27 }, dur: 3,
    intr: { p: V(-0.02, 4.57), hdg: 175, spd: 110 }
  });

  report('Scenario 12 (orbiting helicopter)', {
    own: { spd: 27 }, dur: 3.5,
    intr: { p: V(1.6, 1.1), hdg: 90, spd: 70, legs: [{ turn: 222 }] }
  });
}
