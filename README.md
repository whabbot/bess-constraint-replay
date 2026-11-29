# bess-constraint-replay

## Volume check

From the repo root.

```bash
node --experimental-strip-types --test src/domain.test.ts src/volume.test.ts
node --experimental-strip-types src/volume-check.ts --live 2026-11-18
```

The live command refetches public Elexon BOALF, physical notification, and BOAV bid volumes for `2__PFLEX002`, `E_ARBRB-1`, and `V__PHABI010`. It passes when every published bid row is within 0.0001 MWh and one pass over `fixtures/2026-11-18.json` finishes in under 100 ms.

## Month cache

From the repo root. Delete `cache/elexon` before a cold run.

```bash
node --experimental-strip-types --test src/elexon.test.ts
node --experimental-strip-types src/cache.ts 2026-11-18
```

The cache command selects proxy units for that settlement date from public Elexon reference, MDO, MDB, and BOALF bodies and stores the raw JSON under `cache/elexon`. A repeat run prints `http_requests 0`. The cached read passes under 1s and fails at 1s or above. `--from 2026-11-01 --to 2026-11-25` runs each settlement date in the first month.

## Timeline

From the repo root.

```bash
npm install && npm start
```

Open http://127.0.0.1:4173/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX

The screen lists constraint-unit proxies for that day, the published and computed bid volume for each system bid, confirmed loops, and an estimate total. The first load of a unit fetches public Elexon bid and offer prices into `cache/day-view`. A later load of that day performs no HTTP. Costs on the screen are estimates. Loops stay unconfirmed.

The same URL shows the rule 3A panel. The live page applies no non-storage marks, so the panel reads `notApplied` and does not print a pound delta. Settlement period 32 is the default when the URL omits `period`. The panel prints the NESO Data Portal day-ahead limit and flow for that half-hour from dataset `day-ahead-constraint-flows-and-limits`. Those figures are measurements. They are not a flag that the constraint is active. The first load of a date caches the raw NESO JSON under `cache/neso`.

```bash
npm test
```

This repo will replay GB battery constraint windows from public Elexon and NESO data and estimate repetitive re-trading cost.

The design record is in [docs/decisions.md](docs/decisions.md). The type contract is in [docs/types.md](docs/types.md). The implementation sequence is in [docs/plan.md](docs/plan.md). The throwaway data spike is in [scratch/spike](scratch/spike).

Figures the public data cannot support are estimates. This project does not give trading or investment advice.

## Contributor notes

UI PRs embed committed screenshots inline in the PR body.