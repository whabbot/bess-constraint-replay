# Timeline

The timeline is one page. It shows the proxy banner, the units for the selected day, both volume columns, confirmed loops, and an estimate total. The date, unit, group, and period controls apply on change and put the new values in the URL.

## Sub-features

- `timeline-row` shows acceptance 27575 with the same published and computed megawatt-hours.
- `timeline-banner` shows the proxy banner and the estimate label.
- `timeline-controls` change the URL from the date, unit, group, and period controls.
- `timeline-warm` serves a second load of the same day with no HTTP.

## How to get to it (user POV)

- Start the page with `npm start`.
- Open `/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX`.
- Change **Proxy unit**, **Constraint group**, **Settlement period**, or **Settlement date**.

There is no submit button. A change submits the form.

## Driving it with Chromium

Preconditions:

- The month cache check has already passed.
- `cache/day-view` was deleted before launch, so the first page load is cold.
- Doctor after launch prints `server_alive` and `day_http 200`.
- `google-chrome` is on `PATH`. Playwright uses that Chrome. Do not run `npx playwright install`.

- **Open the day.** The address is `http://127.0.0.1:$PORT/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX`. The banner text contains `Constraint-unit proxy`. The estimate paragraph starts with `Estimate total` and contains `GBP`. The page contains `Every cost is an estimate` and does not contain `final charge`.
- **Read the row.** The row whose first cell is `27575` has period `32`, published MWh `-13.533333`, and computed MWh `-13.533333`.
- **Read the loops line.** The line is `Confirmed loops 0. Every loop is unconfirmed.`
- **Read the unit list.** The **Proxy unit** options are `2__PFLEX002`, `E_ARBRB-1`, and `V__PHABI010`, in that order.
- **Screenshot.** Save the page, before changing a control, to `/tmp/bess-constraint-replay-verify/timeline.png`.
- **Change the unit.** Choose `2__PFLEX002`. The browser URL becomes `/?date=2026-11-18&unit=2__PFLEX002&group=SCOTEX&period=32`. The heading reads `2__PFLEX002 on 2026-11-18`.
- **Change the group.** Set **Constraint group** to `SSE`. The browser URL becomes `/?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=32`.
- **Change the period.** Set **Settlement period** to `31`. The browser URL becomes `/?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=31`.
- **Change the date.** Set the date to `2026-11-19`. The browser URL becomes `/?date=2026-11-19&unit=2__PFLEX002&group=SSE&period=31`. The page says `This settlement date is not in the open fixture.`
- **Open a unit outside the proxy set.** Open `/?date=2026-11-18&unit=2__APOWQ001`. The page says `That unit is not a constraint-unit proxy.` The unit list has no `2__APOWQ001` option.
- **Warm load.** The second GET of the original day URL returns header `X-Http-Requests: 0` and `X-Day-Load-Ms` below `2000`. That clock is the server handler after the day-view cache is filled.
- **Proof.** Save the driver stdout to `/tmp/bess-constraint-replay-verify/timeline.txt`. The last line is `result pass`.

The run script performs these steps with:

```bash
node .cursor/skills/verify-bess-constraint-replay/scripts/drive-timeline.mjs "$BASE" /tmp/bess-constraint-replay-verify /tmp/bess-constraint-replay-verify/node_modules/playwright/index.mjs
```

`$BASE` is `http://127.0.0.1:$PORT`.

## Gotchas

- The date widget can show a locale form such as `11/18/2026`. Judge the URL and the row text.
- The estimate total is a different number from `1443.210703`. That net belongs to the loops check.
- The opened URL includes `group=SCOTEX` and omits `period`. The period input shows `32`. A later change submits every field, so the URL gains `period`.
- The first load can take longer than 2 seconds because it fetches prices and the NESO day-ahead body. The under-2-second gate is the warm load.
- Drive the server this run started. Do not drive a listener you did not start.
