# Rule 3A

The day page includes a rule 3A panel. With no marked non-storage actions, the panel reads `notApplied` and prints the NESO day-ahead limit and flow for the selected group and half-hour.

## Sub-features

- `rule3a-status` reads `notApplied` for the live page, which passes an empty mark list.
- `rule3a-day-ahead` shows the SCOTEX period 32 limit and flow.
- `rule3a-no-delta` leaves the pound delta off the panel.

## How to get to it (user POV)

- Open `/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX`.
- Read the heading **Rule 3A counterfactual**. The group and period inputs show `SCOTEX` and `32`.

## Driving it with Chromium

Preconditions:

- The timeline row check has passed on this same page, before any control changes.
- `cache/neso` was deleted before launch.

- **Read the status.** The panel text contains `notApplied`. It does not contain `replayed`, `Estimate delta`, `GBP`, or `£`. The estimate total elsewhere on the page does contain `GBP`. That amount stays outside this panel.
- **Read the half-hour.** The panel text contains `SCOTEX at 2026-11-18T15:30:00. Day-ahead limit 3350 MW. Day-ahead flow 3087 MW.`
- **Read the source line.** The panel names dataset `day-ahead-constraint-flows-and-limits`.
- **Proof.** The timeline driver stdout contains `panel_currency absent`, `rule3a notApplied`, and the `day_ahead` line above. The screenshot is taken while this panel is on screen. Leave the screenshot out of the git commit.

## Gotchas

- `notApplied` has no pound delta. A panel that prints `Estimate delta` fails this check.
- The limit and the flow are measurements. They are not a flag that the constraint is active.
- The live page has no mark list. Do not add marks to make the panel say `replayed`.
