# Throwaway spike

These scripts answer one question. Can a small TypeScript program and a small Python program both reproduce Elexon's published bid volumes for one settlement date, and what does that imply for the backend.

They are not the product. The volume integral now lives in `src/volume.ts`. These files stay as the recorded 2026-11-26 run.

## Run

From the repo root, with network access.

```bash
python3 scratch/spike/python/spike.py
node --experimental-strip-types scratch/spike/ts/spike.ts
```

The default settlement date is 2026-11-18. Pass another `YYYY-MM-DD` as the first argument. Clock-change days stop before any HTTP call.

## Captured output

`output/python.txt` and `output/typescript.txt` are the stdout of those commands on 2026-11-26. Both exited 0. Ignoring the language name, the command line, the start time, and the elapsed time, the two files match line for line.

The volume lines are the reproducibility check. `published_mwh` is Elexon BOAV `totalVolumeAccepted`. `computed_mwh` is the script. On this run the worst absolute gap was 3.553e-15 MWh across 121 rows.

`loops_confirmed 0` is a fixed line. Both scripts print it for every selected unit, and neither has a branch that can print another number. The public PN payload has no submission timestamp, so these scripts cannot confirm a loop. The measured counts are the repeated system-bid pairs in the same blocks: 147, 125, and 134 inside 3 hours.

Cost lines are estimates for one system bid. They are not an attributed loop cost.

## PN time

`ts/pn-time.ts` asks whether an open feed can time a PN change against a soFlag bid. It is throwaway, same as the volume scripts.

From the repo root, with network access.

```bash
node --experimental-strip-types scratch/spike/ts/pn-time.ts
```

`output/pn-time.txt` is the stdout from 2026-11-29. The process exits 0 for either verdict. The verdict line is computed from the class counts in that file.
