# Replay verification map

Read this index, then use the matching feature file. `scripts/verify.sh` runs every feature in the order below. A run that skips a file is not a pass.

## Baseline

- The checkout root contains `package.json` with name `bess-constraint-replay`.
- Node is 22 or newer. `google-chrome` and `setsid` are on `PATH`.
- The data hosts are `https://data.elexon.co.uk` and `https://api.neso.energy`.
- Evidence goes to `/tmp/bess-constraint-replay-verify/`. Cleanup does not delete that directory.
- One verification holds `/tmp/bess-constraint-replay-verify.lock`. Do not start a second one.

## Proof

- Command proof is the command, stdout, stderr, and exit code.
- Page proof is the Chrome action, the resulting URL, and `timeline.png`.
- Record which feature produced each file.
- An entry point you could not reach is a failure. Name the command and the missing precondition. Do not mark it passed through a different entry point.

## Features

- [Volume check](volume-check.md) refetches public bid volume for 2026-11-18 and matches it to BOAV.
- [Loops and cost](loops-and-cost.md) counts loop findings and prices acceptance 27575.
- [Month cache](month-cache.md) selects the proxy units and proves a warm run does no HTTP.
- [Timeline](timeline.md) opens the day page in Chrome and changes the controls.
- [Rule 3A](rule-3a.md) reads the counterfactual panel on that same page.
