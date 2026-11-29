# bess-constraint-replay

## Volume check

From the repo root.

```bash
node --experimental-strip-types --test src/domain.test.ts src/volume.test.ts
node --experimental-strip-types src/volume-check.ts --live 2026-11-18
```

The live command refetches public Elexon BOALF, physical notification, and BOAV bid volumes for `2__PFLEX002`, `E_ARBRB-1`, and `V__PHABI010`. It passes when every published bid row is within 0.0001 MWh and one pass over `fixtures/2026-11-18.json` finishes in under 100 ms.

This repo will replay GB battery constraint windows from public Elexon and NESO data and estimate repetitive re-trading cost.

The design record is in [docs/decisions.md](docs/decisions.md). The type contract is in [docs/types.md](docs/types.md). The implementation sequence is in [docs/plan.md](docs/plan.md). The throwaway data spike is in [scratch/spike](scratch/spike).

Figures the public data cannot support are estimates. This project does not give trading or investment advice.