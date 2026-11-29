# Loops and cost

The loops check classifies the fixture's system bids and, with `--live`, prices acceptance 27575 in settlement period 32 from public bid and offer bodies.

## Sub-features

- `loops-count` reports the confirmed and unconfirmed findings.
- `loops-price` prices acceptance 27575 and prints the estimate label.

## How to get to it (user POV)

- From the repo root, run the live loops command. It has no date argument. The date, the unit, and the acceptance are fixed in the command.

## Driving it with the shell

Preconditions:

- The volume check has already passed in this run.
- Doctor has printed `iris_credentials not_used`.

- **Run the check.** Run `node --experimental-strip-types src/loops-check.ts --live`.
- **Counts.** Stdout contains `confirmed_findings 0` and `unconfirmed_findings 102`.
- **Price.** Stdout contains `label systemBidCostEstimate`, `acceptance 27575`, `settlement_period 32`, `net_gbp 1443.210703`, and `abs_gap_gbp 0.000000`.
- **Time.** `classify_ms` is below `100`.
- **Result.** Stdout contains `result pass`. The exit code is 0. Stderr is empty.
- **Proof.** Save stdout to `/tmp/bess-constraint-replay-verify/loops.txt`.

## Gotchas

- Confirmed findings stay 0 because the public physical notification has no submission time. Do not fetch IRIS to change that count.
- The net is the price of acceptance 27575 only. The timeline total is a different sum.
