# Volume check

The volume check refetches public BOALF, physical notification, and BOAV bid rows for three units on 2026-11-18 and compares each published bid megawatt-hour with the computed value.

## Sub-features

- `volume-live` refetches the three units and matches every BOAV bid row.
- `volume-time` finishes the fixture pass below 100 ms.

## How to get to it (user POV)

- From the repo root, run the live volume command for 2026-11-18.

## Driving it with the shell

Preconditions:

- Doctor has printed `doctor pass` and `server not_started`.
- `cache/elexon` is absent. The run script deletes it first.

- **Run the check.** Run `node --experimental-strip-types src/volume-check.ts --live 2026-11-18`. Do not add `--write-fixture`.
- **Count.** Stdout contains `boav_bid_rows_total 121` and `matched_total 121`.
- **Gap.** Stdout contains `missing_profile 0`, `profile_gaps 0`, and `profile_overlaps 0`. The last `worst_abs_mwh` value is below `0.0001`.
- **Time.** `fixture_pass_ms` is below `100`.
- **Result.** Stdout contains `result pass`. The exit code is 0. Stderr is empty.
- **Proof.** Save stdout to `/tmp/bess-constraint-replay-verify/volume.txt`.

## Gotchas

- `mixed_sign_rows` can be `1`, with example `V__PHABI010 sp 37 acceptance 3912`. That line does not fail the check.
- `--write-fixture` rewrites `fixtures/2026-11-18.json`. Do not pass it.
- A clock-change date is refused. The date for this check is 2026-11-18.
