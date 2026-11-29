# Month cache

The month cache selects constraint-unit proxies for one settlement date from public reference, MDO, MDB, and BOALF bodies, and stores the raw JSON under `cache/elexon`.

## Sub-features

- `cache-cold` fetches the day and prints the three proxy ids.
- `cache-warm` reads the same day with no HTTP.

## How to get to it (user POV)

- From the repo root, run the cache command for 2026-11-18 twice. Delete `cache/elexon` before the first run.

## Driving it with the shell

Preconditions:

- The loops check has already passed in this run.
- `cache/elexon` does not exist before the cold run.

- **Cold run.** Run `node --experimental-strip-types src/cache.ts 2026-11-18`. Do not add `--write-fixtures`, `--from`, or `--to`.
- **Proxies.** Stdout contains `constraintUnitProxy 2__PFLEX002`, `constraintUnitProxy E_ARBRB-1`, and `constraintUnitProxy V__PHABI010`.
- **Cold HTTP.** The `http_requests` value is greater than 0. Stdout contains `result pass`. The exit code is 0.
- **Warm run.** Run the same command again without deleting `cache/elexon`.
- **Warm HTTP.** Stdout contains `http_requests 0` and the same three proxy lines. `warm_read_ms` is below `1000`. Stdout contains `result pass`. The exit code is 0.
- **Proof.** Save the two stdout streams to `/tmp/bess-constraint-replay-verify/cache-cold.txt` and `cache-warm.txt`.

## Gotchas

- A cold run that prints `http_requests 0` read an existing cache. Delete `cache/elexon` and run it again.
- `--write-fixtures` rewrites `fixtures/proxy/2026-11-18/`. Do not pass it.
- The printed ids must be the three lines above. An id that was not in the response body fails the command before those lines.
