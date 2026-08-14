# Ring Traffic Display — handoff

Prototype of a wearable/panel traffic display: a ring of LEDs showing nearby
aircraft as lit points. Built from a five-slide concept deck, iterated through
a chat session. The two features planned at handoff — scenarios as JSON files
and the randomized trial view — are now built; see "What was built" at the end.

## Files

The project is an Astro site (`npm run dev` / `build` / `preview`), but the
app itself is deliberately plain static files under `public/` — outside the
build pipeline — so `file://` double-click still works and the Node tooling
can `require()` the shared core. Astro contributes the dev server and the
deployable `dist/`. There is no landing page: the viewer IS the site root.

| File | What it is |
|---|---|
| `public/index.html` | The device viewer, served at `/`. Also opens directly via double-click (see bundle note). Mobile-friendly (touch targets, coarse-pointer slider). |
| `public/trial-c9c4ecc0.html` | Randomized pilot trial: display only, steer with ←/→, counterfactual scoring, replay. **Deliberately unlisted** — no page links to it; give subjects the URL directly (`/trial-c9c4ecc0.html`). It also has no link out to the viewer, so subjects can't wander into the colour key mid-study. Renaming the file changes the URL. |
| `public/ring-core.js` | Shared logic: display encoding, kinematics, scenario validation/inflation, trial integrator + scoring, painting. Loaded by both pages and `require()`-able from Node. |
| `public/scenarios/*.json` | One file per scenario. `index.json` is the manifest that names them, in menu order. |
| `public/scenarios-bundle.js` | GENERATED from the JSON by `build-scenarios.js`. `file://` fallback — do not edit. |
| `build-scenarios.js` | Node. Validates all scenario JSON and regenerates the bundle. Run after any scenario edit. |
| `generate-fixture.js` | Node. Regenerates `scenario-fixture.json`; `--check` diffs without writing (exit 1 on drift). |
| `scenario-tools.js` | Node-only authoring aids: inverse geometry solver + trace harness. Not shipped to the browser. Run `node scenario-tools.js` for a demo. |
| `scenario-fixture.json` | Ground truth for all 15 scenarios in both modes. Regression fixture — see "Don't break this". |
| `HANDOFF.md` | This file. |

`npm test` = `build-scenarios.js` + `generate-fixture.js --check` — run it
after touching scenarios or core logic.

---

## The encoding

The device is a ring of 36 LEDs (10° per LED). Top of the ring is straight
ahead. There are two display modes, and comparing them is the point of the
prototype — this is not a settled design with one right answer.

### CPA mode (the source deck's encoding)

- **White LED, steady** — where the traffic is *right now*.
- **Colour LED, flashing** — bearing to the **Closest Point of Approach**.
- Colour = how close it will get. Flash rate = how soon.

| Colour | Meaning |
|---|---|
| Cyan | Nearby but already diverging. Informational. Steady, not flashing. |
| Amber | Converging, CPA ≥ 2 nmi |
| Red | Converging, CPA < 2 nmi |

| Flash | Meaning |
|---|---|
| Steady | Not converging |
| 1 Hz | More than 1 minute to CPA |
| 4 Hz | Under 1 minute to CPA |

**Two corrections were made to the original deck, both confirmed by the
customer.** Worth knowing so they don't get reverted:

1. **The deck's slide-1 legend is the authority on which marker is which.**
   White = *current traffic bearing*; colour = *bearing to CPA*. An earlier
   build had these inverted (bright colour at the current position, dim mark
   at CPA). Slides 3 and 5 confirm the legend: on slide 3 the yellow sits at
   10-11 o'clock while the white sits at 1-2 o'clock.
2. **The deck's legend has two typos.** Amber and red are both labelled
   "<2 nmi CPA", and slow flash and fast flash are both labelled
   "> 1 min to CPA". Slide 3 (amber at a 3 nmi CPA) resolves the first:
   amber = CPA ≥ 2 nmi. The second is self-evidently a `<`/`>` slip.

### Range mode

No prediction at all. **One colour LED, steady, at the traffic's current
bearing**, coloured by present range only: red < 1 nmi, amber < 3, cyan < 6,
dark beyond. No white marker, no flashing, no CPA cross in the plan view.

This exists because CPA mode is more useful when it's right and actively
misleading when the intruder manoeuvres — which aircraft do constantly.
Range mode never lies, degrades gracefully with bad data, doesn't need the
intruder to broadcast velocity, and a pilot can verify it against what they
see out the window. It also cannot resolve an alert that stops being a
threat, and it's silent while a fast target closes from far away.

Scenarios 2, 3, 10 and 12 are the clearest statements of the trade-off.

### Confirmed design decisions

Asked and answered during the session. Don't re-litigate without new input:

- White "traffic now" LED stays **steady**; only the CPA marker flashes.
- The cyan diverging advisory **extinguishes at 5 nmi** as the target opens.
- The ring has **36 LEDs** (10° each).

### Still open

These will change the code and have no answer yet:

- **Multiple targets.** With several in range, does the ring show all of them,
  the top 2-3, or only the highest threat? Currently it shows all of them,
  which scenario 15 demonstrates is unreadable.
- **Post-CPA behaviour.** The alert currently drops from red to cyan the
  instant CPA passes, while the traffic is still half a mile away and visually
  closing. Mathematically correct, arguably dangerous. TCAS holds an RA until
  separation is genuinely achieved.
- **No traffic vs. no data.** Both are a dark ring. A pilot cannot tell "sky
  is clear" from "receiver lost GPS ten minutes ago", and the first reading is
  the dangerous one. Every certified traffic system has an explicit fail
  annunciation. Nothing in the prototype addresses this.
- **Vertical separation.** The concept has none. An earlier build had a
  three-LED altitude column in the ring centre; it was removed to keep the
  display faithful to the deck. Traffic 2,000 ft above with a 0.5 nmi lateral
  CPA currently lights up bright red.
- **Heading vs. track.** The ring is body-referenced (it reads heading). The
  CPA maths is track-based. At 27 kt a 15 kt wind puts track 30°+ off heading,
  routinely. That's a third of a clock face, and it's a hardware requirement
  (magnetometer, rotation compensation) hiding inside a display concept.

---

## Code map — `ring-core.js`

Shared by both pages and the Node tooling (UMD-ish: `window.RingCore` in the
browser, `module.exports` in Node). Roughly in order:

| Section | Contents |
|---|---|
| `CONFIG` | Every tunable threshold. Flash rates, colour bands for both modes, alert horizon. **All of these are assumptions, not deck specifications.** They are the survey variables. |
| `C` | Colour constants. |
| Vector helpers | `V add sub mul dot len hdgToVec wrap360`. Units: **nmi, knots, hours**; turn rates in **deg/min**; +y north, +x east. |
| `cpa()` | Closest point of approach from current relative state. |
| `cpaState()` / `rangeState()` | What one target shows. `displayState(own,intr,mode)` dispatches — mode is a parameter now, not a global. |
| `stepLeg()` / `intrAt()` | Constant-rate turn integration, closed form, piecewise over legs. |
| `validateScenario()` / `inflate()` | JSON schema → internal shape. Unknown keys and bad types **throw**; both pages show a red failure banner rather than flying a typo'd scenario straight. |
| `mirrorInflated()` | Left/right mirror: negates x, headings, turn rates. Used by the trial. |
| `TRIAL`, `integrate()`, `statesAt()`, `analyze()`, `scoreTrial()` | The trial's fixed-step (20 Hz) ownship integrator, input-timeline replay and counterfactual scoring. Node-testable. |
| `loadScenarios()` | Browser: fetch `scenarios/index.json` + files; fall back to `window.SCENARIO_BUNDLE` on `file://`. |
| `buildRing()` / `paintRing()` / `paintPlan()` | Painting. Higher threat wins an LED collision; plan view is track-up and follows ownship. |

`index.html` (the viewer) keeps only the viewer app (menu, transport,
readout, rAF loop). The trial page keeps only the trial state machine.

### Scenario schema (JSON, one file per scenario)

```json
{
  "id": "12-helicopter-orbit",
  "title": "Helicopter orbit",
  "description": "Shown as the menu tooltip and in trial results.",
  "tags": ["manoeuvring", "single-target", "false-alarm"],
  "agency": "low",
  "duration_min": 3.5,
  "plan_scale_nmi": 3,
  "ownship": { "speed_kt": 27, "heading_deg": 0 },
  "intruders": [
    { "label": "helicopter",
      "position_nmi": { "x": 1.6, "y": 1.1 },
      "heading_deg": 90,
      "speed_kt": 70,
      "legs": [ { "turn_deg_per_min": 222, "dur_min": 1.2 } ] }
  ]
}
```

`agency` is optional (`"low"` marks scenarios the pilot can barely influence —
currently only 03; the trial excludes them from aggregate verdicts). `legs`
semantics are unchanged: `dur_min` in minutes, **the last leg runs forever**,
positive turn is right/clockwise. Omit `legs` for straight flight. Ownship is
per-file now (no shared object), always starting at the origin.

After editing any scenario JSON: `node build-scenarios.js` (revalidates and
regenerates the `file://` bundle), then `node generate-fixture.js --check`.
Add new files to `public/scenarios/index.json` — menu order is manifest
order, and the menu sizes itself to whatever the manifest lists.

Ownship is always straight and level at 27 kt / 50 km/h — a paraglider or
ultralight. Every intruder is powered: speeds present are 60, 70, 110, 130,
160 and 250 kt. **No gliders or paragliders as intruders** — that was an
explicit customer instruction, and scenario 12's orbiting helicopter is the
replacement for a thermalling-glider scenario that was cut.

### The scenarios

Sequences are 9 samples across the run. `.` dark, `c` cyan, `a` amber, `R` red.
For multi-target scenarios the sequence is the composite (highest threat).

| # | Encounter | Targets | CPA mode | Range mode |
|---|---|---|---|---|
| 1 | Light single crossing R→L, 2.6 nmi CPA | 1 | `aaaaaaacc` | `.ccccaaac` |
| 2 | Helicopter already past and opening | 1 | `ccccccc..` | `Raaaccccc` |
| 3 | Jet from dead astern, 224 kt closure | 1 | `RRRRRRccc` | `...caaRac` |
| 4 | Head-on light single, 137 kt closure | 1 | `RRRRRRccc` | `ccaaaRRaa` |
| 5 | Crossing L→R (mirror of 1) | 1 | `aaaaaaccc` | `.ccccaaac` |
| 6 | Fast close pass abeam, 187 kt closure | 1 | `RRRRRcccc` | `ccaaRRaac` |
| 7 | Distant transit, never inside 5.6 nmi | 1 | `.........` | `.....ccc.` |
| 8 | Slow overtake from behind, 34 kt closure | 1 | `RRRRRRccc` | `aaaRRRRRa` |
| 9 | Steady 10°/min turn into you | 1 | `aaRRRRRRc` | `...ccaaRR` |
| 10 | Red alert that **resolves** — turns away | 1 | `RRaaaac..` | `...cccccc` |
| 11 | Departing, then standard-rate 180 back | 1 | `ccccaRRRR` | `aaccccaaR` |
| 12 | Helicopter orbiting at 222°/min | 1 | `cRRccRRcc` | `aaaaaaaaa` |
| 13 | Threat + non-threat, separated bearings | 2 | `RRRRRRccc` | `aaaaaRRaa` |
| 14 | Two targets, **same bearing**, different outcomes | 2 | `RRRRRRacc` | `cccaaRRaa` |
| 15 | Four powered aircraft at once | 4 | `RRRRRRRRR` | `aaaaaaRaa` |

**The interesting ones:**

- **7** is the false-alarm control. CPA mode is correctly silent throughout;
  range mode lights cyan for a third of the run for nothing.
- **10** is the case that flatters CPA mode. Predicted CPA walks 0.3 → 2.1 →
  4.4 nmi as the intruder turns away, and the alert de-escalates. Range mode
  can't do that.
- **12** is the case that damns it. An orbiting helicopter that never comes
  within 1.3 nmi makes the display strobe red/cyan twice per orbit, because
  the instantaneous velocity vector sweeps through you. Any aircraft whose
  velocity rotates faster than the alerting logic updates does this.
- **14** tests 10° LED resolution directly. Two targets start at the same
  bearing; one misses by 2.98 nmi, one by 0.56.
- **15** is solid red for the entire run from four aircraft, exactly one of
  which (the jet, 0.67 nmi) matters. Neither mode distinguishes it. The fix
  isn't in the colour scheme — it's target prioritization, which is a harder
  problem than the ring itself.

### Don't break this

`scenario-fixture.json` records the composite sequence and per-target minimum
range for all 15 scenarios in both modes. Any change to a sequence means the
geometry or thresholds moved.

`node generate-fixture.js --check` verifies the committed fixture against the
live code and scenario JSON (byte-identical or exit 1 with a line diff); drop
`--check` to regenerate after an intentional change. The JSON port was
verified this way — the regenerated fixture is byte-identical to the one
generated from the original in-HTML array.

### Authoring new scenarios — read this before hand-picking vectors

**Do not choose intruder start vectors by hand.** It is very easy to pick a
heading whose relative velocity runs nearly along the ownship track, which
pins the CPA bearing to 359-360° for the entire encounter. The flashing marker
then sits on the nose, unmoving, and the two-marker design conveys nothing.
That bug shipped once and the customer caught it.

Use `scenario-tools.js` instead. Specify the *outcome* and let it solve
backwards:

```js
const { find, report, V } = require('./scenario-tools');

// "traffic first appears head-on, passes 0.30 nmi ahead, 2 min from now,
//  intruder doing 110 kt"
find(/*wantB0*/ 0, /*CPA nmi*/ 0.30, /*minutes*/ 2.0, /*intruder kt*/ 110);
// → {p:{x:-0.019, y:4.574}, hdg:175.0, spd:110, B0:359.8, closure:136.9}

report('my new scenario', {
  own: { spd: 27 }, dur: 3,
  intr: { p: V(-0.02, 4.57), hdg: 175, spd: 110 }
});
```

Sanity checks before adding a scenario:

- CPA bearing should sit **well off 000** and hold roughly steady.
- `scale` ≈ `ceil(maxRange × 1.15)` so the plan view frames the encounter.
- Confirm the sequence actually exercises the states you intended.

Manoeuvring scenarios (9, 10, 11) were found by parameter search rather than
solved analytically — there's no closed form once the intruder turns. The
search loops are straightforward; see the git history of this session or
rewrite them as needed.

---

# What was built (this session)

Both planned features are implemented and verified. Decisions taken, in case
they need revisiting:

## 1. Scenarios as JSON — done

- One JSON file per scenario in `scenarios/`, ordered by
  `scenarios/index.json`. Schema as planned (see code map above), plus the
  optional `"agency"` field the trial section asked for.
- **`file://` decision:** fetch the manifest when served over http; on
  `file://` (where browsers refuse sibling fetches — a manifest alone does
  not fix that) fall back to `scenarios-bundle.js`, generated by
  `node build-scenarios.js` and loaded via `<script src>`, which `file://`
  allows. Double-click still works; editing JSON while using a dev server
  needs no rebuild.
- Menu renders numbered buttons (title + description in the tooltip; the
  scenario name shows in the geometry readout — customer preference).
  Validation throws
  on unknown keys / bad types; both pages show a red banner instead of
  silently flying a typo'd scenario straight.
- Fixture regenerated after the port: **byte-identical**
  (`node generate-fixture.js --check` is the ongoing guard).

## 2. Randomized trial view — done (`public/trial-c9c4ecc0.html`)

Implemented as specified: 20 Hz fixed-step ownship integrator, recorded
`{step, input}` timeline, replay/scrub by re-integration, intruders still
closed-form. Counterfactual baseline scoring with the ±0.1 nmi buckets;
per-trial reaction time (from first lit LED), direction correctness (against
the CPA bearing in CPA mode, current bearing in range mode; ±10° of dead
ahead/astern scored as neither), reversal count, <0.5 nmi flag. Scenario
order shuffled, modes counterbalanced (half/half, shuffled), independent 50%
left/right mirror per trial. During a trial: ring only — no plan view,
scenario title or geometry toggle. The colour/flash key is withheld until the
results screen. Results: per-trial table, per-mode aggregate (low-agency
trials excluded from verdict counts), JSON download, and per-trial replay
with the plan view.

Additions beyond the spec, both customer-requested mid-build:

- **Hold ↑ to fast-forward** simulated time 4×. Usage is logged per trial
  (`ffwdEvents`), flagged `ffwd` in the results table, and those trials are
  excluded from mean-reaction aggregates — reaction times under acceleration
  are not comparable.
- **Time indicator during trials**: thin progress bar + elapsed clock under
  the ring, with a ▶▶ marker while fast-forwarding.

Turn rate defaults to 20°/s (configurable on the intro screen, 5–45;
the coordinated-turn note `ω = 1091·tan(bank)/TAS` is why the range is so
high for a 27 kt aircraft).

Debug-only URL params: `?speed=N` (accelerate sim time, cap 20) and
`?trials=N` (shorten the session). Data collected with either set is not a
valid measurement.

Verified: Node tests for the integrator/scoring (straight-flight drift
< 1e-13 nmi vs closed form; empty timeline scores exactly "no change";
determinism; mirror symmetry of scores; reversal counting; a 90° dodge on
the head-on gains +1.02 nmi while a full-run hard turn against the astern
jet gains only +0.29 — the low-agency finding, quantified), plus a full
browser session end-to-end (both pages, both load paths, results table,
ffwd flag, replay).

One browser behaviour worth knowing: when the window is occluded, Chrome
stops animation frames, so simulated time **pauses** rather than jumping —
the dt cap makes resume graceful. Fine for real subjects with the window
focused; it is why automated testing used `?speed`.

## Not built / next

- The **"Still open"** design questions above (multi-target policy, post-CPA
  behaviour, no-traffic vs no-data, vertical separation, heading vs track)
  are all still open.
- **Distractor task** for measuring *noticing* rather than *reading* —
  see the measurement limitation below. NASA-TLX is the standard instrument.
- Nothing persists trial results beyond the JSON download; no subject IDs or
  session aggregation across subjects.

### Known measurement limitation

Every subject in this trial is staring at the device, because it's the only
thing on screen. The real failure mode for a small traffic display is that it
flashes red for forty seconds while the pilot is heads-down or looking out at
the wrong quadrant. Measuring *noticing* rather than *reading* needs a
distractor task, which is a substantially bigger build. Worth scoping
separately.
