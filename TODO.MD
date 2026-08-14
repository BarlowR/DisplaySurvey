# TODO

Done this session: scenarios ported to JSON (`scenarios/` + manifest + `file://`
bundle, fixture byte-identical) and the randomized trial view (unlisted, see
HANDOFF.md for its URL:
20 Hz integrator, input timeline, counterfactual scoring, mirroring, replay,
↑ fast-forward, in-trial time bar). Details in HANDOFF.md → "What was built".

## Open design questions (need customer input, not just code)

- [ ] **Multiple targets** — show all / top 2-3 / highest threat only?
      Scenario 15 demonstrates "all" is unreadable. Real fix is target
      prioritization, which is a harder problem than the ring itself.
- [ ] **Post-CPA behaviour** — alert drops red → cyan the instant CPA passes,
      while traffic is still close and visually closing. TCAS holds the alert
      until separation is genuinely achieved.
- [ ] **No traffic vs no data** — both are a dark ring today. Needs an explicit
      fail annunciation; every certified traffic system has one.
- [ ] **Vertical separation** — traffic 2,000 ft above with a 0.5 nmi lateral
      CPA lights bright red. (An altitude column existed once; removed to stay
      faithful to the deck.)
- [ ] **Heading vs track** — ring is body-referenced, CPA maths is track-based.
      At 27 kt a 15 kt wind puts them 30°+ apart. Hardware requirement hiding
      in the display concept.

## Trial / survey build-out

- [ ] Subject IDs + persistence — results currently exist only as a per-session
      JSON download; no aggregation across subjects.
- [ ] Distractor task to measure *noticing* rather than *reading*
      (NASA-TLX if workload is measured). Scope separately — bigger build.
- [ ] Decide whether the withheld-key/first-read protocol needs a post-trial
      questionnaire ("what did you think the colours meant?").
- [ ] Pilot the pilot study: run 2–3 people through the full 15-trial session
      and check duration/fatigue; `?trials=` exists for dry runs.

## Housekeeping

- [ ] `git init` + first commit (nothing is under version control;
      `.gitignore` for node_modules/dist already exists).
- [x] `npm test` wraps `build-scenarios.js` + `generate-fixture.js --check`
      (added with the Astro setup).
- [ ] Pick a deploy target for the Astro build (`npm run build` → `dist/`)
      when the survey needs to reach remote subjects.
