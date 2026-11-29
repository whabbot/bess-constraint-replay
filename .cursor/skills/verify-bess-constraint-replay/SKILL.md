---
name: verify-bess-constraint-replay
description: Drive bess-constraint-replay from a checkout and prove the open-data volume check, the loops and cost check, the month cache, and the timeline page in Chrome. Use after a change to those checks or when an agent must show the 2026-11-18 replay still passes.
---

# Verify bess constraint replay

Run this skill from the root of a checkout. It is the whole procedure. Do not read `docs/`, `README.md`, or `src/` to decide a pass, a flag, or a URL.

The screen is the page an engineer opens. The three command checks are the other checks. The rule 3A panel is on that same page.

## Open data

The checks call `https://data.elexon.co.uk` and `https://api.neso.energy`. Do not call any other data host. Do not set a client id, a client secret, a queue name, or a service-bus connection string. Do not call `elexon-insights-iris.servicebus.windows.net`. Do not call `archive.data.elexon.co.uk`. Do not pass `--write-fixture` or `--write-fixtures`.

## One run in a checkout

`scripts/verify.sh` takes `/tmp/bess-constraint-replay-verify.lock` for the run. A second run in any checkout fails while that lock exists. Cache files live under `cache/` in the checkout the script was started in. Do not start a second script in that checkout. The script kills only the server pid it wrote to the evidence directory. Do not kill a process by name.

If a run is killed and the lock directory remains, delete `/tmp/bess-constraint-replay-verify.lock` only after `kill -0` on the pid in `/tmp/bess-constraint-replay-verify/server.pid` fails.

## Pass

Run:

```bash
.cursor/skills/verify-bess-constraint-replay/scripts/verify.sh
```

Pass requires exit code 0, the last stdout line `verify pass`, and every file named in Evidence still present after the script exits.

`mixed_sign_rows` may print. That line is not a failure.

The screen total is the sum of priced system bids for the selected unit. It is a different number from the loops net. Do not fail the page because the total is not `1443.210703`.

Required command lines:

- Volume stdout contains `settlement_date 2026-11-18`, `units 2__PFLEX002 E_ARBRB-1 V__PHABI010`, `boav_bid_rows_total 121`, `matched_total 121`, `missing_profile 0`, `profile_gaps 0`, `profile_overlaps 0`, and `result pass`. `worst_abs_mwh` is below `0.0001`. `fixture_pass_ms` is below `100`. Exit code 0.
- Loops stdout contains `confirmed_findings 0`, `unconfirmed_findings 102`, `label systemBidCostEstimate`, `acceptance 27575`, `settlement_period 32`, `net_gbp 1443.210703`, `abs_gap_gbp 0.000000`, and `result pass`. `classify_ms` is below `100`. Exit code 0.
- Cold cache stdout contains `constraintUnitProxy 2__PFLEX002`, `constraintUnitProxy E_ARBRB-1`, `constraintUnitProxy V__PHABI010`, and `result pass`. `http_requests` is greater than 0.
- Warm cache stdout contains those three proxy lines, `http_requests 0`, and `result pass`. `warm_read_ms` is below `1000`.
- Timeline stdout contains `timeline_url /?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX`, `banner Constraint-unit proxy`, an `estimate_text` line that starts with `Estimate total` and contains `GBP`, `loops_text Confirmed loops 0. Every loop is unconfirmed.`, `row 27575 32 -13.533333 -13.533333 unconfirmed`, `proxy_options 2__PFLEX002 E_ARBRB-1 V__PHABI010`, `group_value SCOTEX`, `period_value 32`, `panel_currency absent`, `rule3a notApplied`, `day_ahead SCOTEX at 2026-11-18T15:30:00. Day-ahead limit 3350 MW. Day-ahead flow 3087 MW.`, `unit_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SCOTEX&period=32`, `group_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=32`, `period_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=31`, `date_change_url /?date=2026-11-19&unit=2__PFLEX002&group=SSE&period=31`, `unknown_date This settlement date is not in the open fixture.`, `outside_proxy not offered`, and `result pass`. The `GBP` on `estimate_text` is the page total. The rule 3A panel must not contain `GBP` or `£`.
- Warm day-view stdout contains `warm_x_http_requests 0`. `warm_x_day_load_ms` is below `2000`. That header is the server handler clock for Elexon quote reads, from the start of the request until the HTML is finished, after `cache/day-view` is filled. The warm server log line contains `http_requests 0 neso_http_requests 0`. The cold server log line contains `neso_http_requests` with a count above 0.
- `git status --short -- fixtures src package.json` is empty.

## Launch

From the repo root, the script installs npm dependencies, deletes `cache/elexon` and `cache/day-view`, runs the three command checks, then starts the page.

The page command is `npm start`, which runs `node --import tsx src/app/server.ts`. The script exports `PORT`. It uses `4173` when `http://127.0.0.1:4173/` does not answer. When that port answers, it binds a free port instead. It does not kill the other listener.

Ready means the server log contains `timeline http://127.0.0.1:$PORT/` and a GET of `/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX` returns HTML that contains `Constraint-unit proxy` and `Estimate total`. The first GET waits on public Elexon price bodies and one NESO day-ahead body. Give it up to 120 seconds. An omitted `period` renders as `32`.

## Doctor

Doctor is read-only. Run it when a later step looks wrong.

```bash
.cursor/skills/verify-bess-constraint-replay/scripts/doctor.sh /tmp/bess-constraint-replay-verify
```

Before the server exists, the pass lines are `repo bess-constraint-replay`, `strip_types ok`, `fixtures present`, `browser google-chrome`, `network_host https://data.elexon.co.uk`, `network_host https://api.neso.energy`, `iris_credentials not_used`, `server not_started`, and `doctor pass`. Node must be 22 or newer. `setsid` and `google-chrome` must be on `PATH`.

After launch, the same command must also print `server_alive` and `day_http 200`. The pid it prints is the pid the launch wrote.

## Drive

`scripts/verify.sh` drives every feature in [features/README.md](features/README.md), in this order: volume, loops and cost, month cache, timeline, rule 3A. Run one script. Do not run the features in parallel. They share the public APIs and, inside one checkout, `cache/`. The timeline and rule 3A features share one Chrome session.

The timeline driver opens Chrome through Playwright's `channel: "chrome"`. It does not download a Playwright browser. The script installs `playwright@1.57.0` under the evidence directory.

## Evidence

The script writes proof to `/tmp/bess-constraint-replay-verify/`. Keep these files after the script exits:

- `volume.txt`, `loops.txt`, `cache-cold.txt`, `cache-warm.txt`
- `timeline.txt`, `timeline.png`
- `timeline-cold.headers`, `timeline-warm.headers`
- `server.log`, `doctor-before.txt`, `doctor-after.txt`

`timeline.png` is the Chrome screenshot of `/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX` before any control changes. The date widget may show a locale form such as `11/18/2026`. The pass is the URL, the row text, and the rule 3A panel. Do not commit the screenshot.

## Cleanup

The script's exit trap kills the server process group recorded in `server.pid`, deletes `cache/elexon`, `cache/day-view`, and `cache/neso` in that checkout, and removes the lock directory. It does not delete `/tmp/bess-constraint-replay-verify/`. A pass that deletes the screenshot or the stdout files is a fail.

Confirm the evidence files are still non-empty, then confirm `git status --short -- fixtures src package.json` is empty.

## Helpers

Run these from the repo root. The scripts are executable.

- `.cursor/skills/verify-bess-constraint-replay/scripts/verify.sh` runs launch, doctor, every feature, evidence, and cleanup.
- `.cursor/skills/verify-bess-constraint-replay/scripts/doctor.sh /tmp/bess-constraint-replay-verify` is the read-only check.
- `.cursor/skills/verify-bess-constraint-replay/scripts/drive-timeline.mjs <baseUrl> <evidenceDir> <playwrightEntry>` drives the page. `verify.sh` passes `baseUrl` from `base-url.txt`, the evidence directory, and `<evidenceDir>/node_modules/playwright/index.mjs`.

## Keeping the map current

When the app changes, run `/maintain-verification-skill` so this map stays aligned with the checkout.
