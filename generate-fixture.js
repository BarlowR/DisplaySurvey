/* =====================================================================
   generate-fixture.js — regenerate scenario-fixture.json from the
   scenario JSON files, exercising the same core the viewer runs.

   Usage:  node generate-fixture.js            # writes scenario-fixture.json
           node generate-fixture.js --check    # writes nothing, diffs, exit 1 on drift

   The fixture records the composite band sequence (9 samples across the
   run) and per-target minimum sampled range, for all scenarios in both
   modes. Any change to a sequence means the geometry or thresholds moved.
   ===================================================================== */
const fs = require('fs'), path = require('path');
const core = require('./public/ring-core');
const { C, V, add, mul, hdgToVec, len, displayState, intrAt, inflate, rank } = core;

const SAMPLES = 9;                       // sample points per run (k = 0..8)
const GLYPH = c => c === C.red ? 'r' : c === C.amber ? 'a' : c === C.cyan ? 'c' : 'd';

const dir = path.join(__dirname, 'public', 'scenarios');
const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const scenarios = idx.scenarios.map(f =>
  inflate(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))));

const rows = [];
for (const mode of ['cpa', 'range']) {
  scenarios.forEach((sc, n) => {
    const minRange = sc.intrs.map(() => Infinity);
    let seq = '';
    for (let k = 0; k < SAMPLES; k++) {
      const t = (sc.dur * k / (SAMPLES - 1)) / 60;        // hours
      const own = { ...sc.own, p: add(sc.own.p, mul(sc.own.v, t)) };
      let worst = null;
      sc.intrs.forEach((i, j) => {
        const q = intrAt(i, t);
        const intr = { ...i, p: q.p, hdg: q.hdg, v: hdgToVec(q.hdg, i.spd) };
        const st = displayState(own, intr, mode);
        minRange[j] = Math.min(minRange[j], st.range);
        if (rank(st.color) > rank(worst)) worst = st.color;
      });
      seq += GLYPH(worst);
    }
    rows.push({ id: n + 1, mode, targets: sc.intrs.length, dur: sc.dur,
                seq, minRange: minRange.map(r => Math.round(r * 100) / 100) });
  });
}

const out = JSON.stringify({
  generated: 'ground truth from ring-display-viewer.html',
  samples: SAMPLES,
  scenarios: rows
}, null, 2);

const target = path.join(__dirname, 'scenario-fixture.json');
if (process.argv.includes('--check')) {
  const cur = fs.readFileSync(target, 'utf8');
  if (cur === out) { console.log('fixture OK — byte-identical'); }
  else {
    console.error('FIXTURE DRIFT — regenerated output differs from scenario-fixture.json');
    const a = cur.split('\n'), b = out.split('\n');
    for (let i = 0; i < Math.max(a.length, b.length); i++)
      if (a[i] !== b[i]) console.error(`  line ${i + 1}:\n    have: ${a[i]}\n    want: ${b[i]}`);
    process.exit(1);
  }
} else {
  fs.writeFileSync(target, out);
  console.log('wrote', target);
}
