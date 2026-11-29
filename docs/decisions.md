# Decisions

This file records choices for the replay tool. Each entry has the date, the decision, the options considered, the evidence, and who decided. An item marked Wail-pending is waiting on Wail.

## 2026-11-26 Pin every pstack role to a Grok model

Decision. `.cursor/rules/pstack-models.mdc` is always applied. The budget is medium, which sets effort at high. Every current pstack role uses a detected Grok slug.

Options considered.

- The setup-pstack skill defaults use Claude and Gemini slugs. The invoking message requires Grok for every role.
- The mapping on `whabbot/hackathon-radar` branch `cursor/hackathon-radar-v1-cb11` is the source for the Grok choices. `main` on that repo has no rules file.
- A bare `grok-4.7` slug has no effort token. It is absent from this session's Task model list.

Evidence. `gh api` read `.cursor/rules/pstack-models.mdc` from that branch. This session's detected Grok slugs are `grok-4.7` at low, medium, high, and xhigh, with and without `-fast`, and `cursor-grok-4.6` at the same efforts.

Who decided. Wail required Grok-only roles and a copy of that mapping. The agent applied the current setup-pstack role list to those choices.

### Slug substitution

The source file writes `grok-4.6-high` on the panel roles. This session's Task list includes `cursor-grok-4.6-high` for that generation. The panel lines use `cursor-grok-4.6-high`.

Wail-pending. Say if those seats should be `grok-4.7-high` instead.

### Lines left out

setup-pstack step 2 drops retired roles. These source lines were not copied.

- `hardest tasks`
- `how explorer`
- `how explainer`
- `why investigators`
- `why synthesizer`
- `reflect tooling`
- `reflect judgment, divergent, synthesizer`
- `architect runners`

### Budget

The source file sets medium, which means high effort. The agent kept that budget.

Wail-pending. Say if you want large, which means xhigh, or small, which means medium.

### Skill offers left open

This repo has no project verification skill and no formal verification skill. setup-pstack offers to generate either one.

Wail-pending. Say if you want either skill generated. This design pass did not generate them.

### Older-file migration

The source file has no `# defaults` line. On a file like that, setup-pstack treats `grok-*` in several roles as stale and would write Claude slugs instead. This file keeps the Grok slugs, because the source comment and the invoking message both require them. It also adds `# defaults: 3`. With that line present, a later setup run leaves these role values alone.

### Cross-vendor judge

Arena's cross-judge is specified as another vendor than the parent. The parent here is Grok, and every pool entry is Grok. A later arena in this repo skips that judge and records the skip.

## 2026-11-26 Use TypeScript for the replay backend

Decision. The replay code will be TypeScript. The React screen and the volume math share one language.

Options considered.

- A Python service that the screen calls.
- TypeScript only. The throwaway TypeScript spike is the seed for the volume function.

Evidence. On 2026-11-26 both scripts fetched settlement date 2026-11-18. Each matched 121 Elexon BOAV bid rows for `2__PFLEX002`, `E_ARBRB-1`, and `V__PHABI010`. The worst absolute gap was 3.553e-15 MWh. The stdout is `scratch/spike/output/python.txt` and `scratch/spike/output/typescript.txt`. After dropping the language name, the command, the start time, and the elapsed time, those files match line for line.

Python took 22.9s. TypeScript took 6.4s. Both made 154 HTTP requests, and TypeScript ran second. A warm server or connection reuse can explain the gap. It is not the reason for the choice. The volume match is float64 rounding of a linear integral, and the same rows match in both languages.

Who decided. The agent, from that run.

Wail-pending. Say if the service should be Python anyway.

## 2026-11-26 Core types

Decision. `docs/types.md` is the type contract. A confirmed loop needs a timestamped FPN rise and a further system bid. A public PN with no submission time is `unconfirmed`. A system-bid cost estimate is not a loop cost. A 3A result is `notApplied` or `replayed`.

Options considered.

- The sketch from arena runner `cursor-grok-4.6-high`, saved during the run at `/tmp/arena/candidate-b/types.md`. That sketch is the base. It brands the scalars, keeps a confirmed loop as a three-step tuple, and refuses to price an unconfirmed finding.
- A smaller status union with no brands, and one cost function for both loops and ordinary system bids. One cost function can present an ordinary bid as loop cost, so that shape lost.

Grafts on the base.

- `priceSystemBid` is separate from `attributeLoopCost`.
- `Counterfactual3A` uses `notApplied` when no non-storage action is marked. A zero delta exists only after a replay has run.
- GSP ids stay `_N` and `_P`.
- Acceptance ids stay numbers.
- The day-ahead type is one half-hour with group, limit, and flow. It has no BM unit list and no inferred active flag.
- Rules 3AA and 3AA Max are not types in this contract. They are later plan items.
- The sketch's third step is a further acceptance plus a day-ahead window and `constraintStillRelevant: true`. The contract's third step is a further system bid. The window stays off that step. A day-ahead half-hour does not establish that the constraint was still relevant.

Arena runners were `grok-4.7-high`, `cursor-grok-4.6-high`, and `grok-4.7-high-fast`. At the pick, only `cursor-grok-4.6-high` had written a file. The cross-vendor judge did not run, because every allowed model is Grok and the parent is Grok.

Who decided. The agent. Wail reviews the contract before implementation.

## 2026-11-26 MVP month and 3A membership

Decision. The first month is 1 November 2026 through 25 November 2026. The spike scanned MDO and MDB for every period on 18 November 2026 and found rows. Rule 3A does not invent a unit-to-constraint map. With no marked non-storage action, the result is `notApplied`.

Evidence. Spike stdout for the 18 November scan, and NESO day-ahead fields `Constraint Group`, `Date_ Time GMT_BST`, `Limit_MW`, `Flow_MW` with no BM unit column. The 2025 limit is in the correction below, not in this paragraph.

Who decided. The agent.

Wail-pending. Say if the first month must be calendar 2025, and say if you want a hand list of non-storage units for a constraint group so 3A can return `replayed`.

## 2026-11-26 Corrections after the design-trail read

The design-trail read on 2026-11-26 flagged five places where a sentence was stronger than its evidence. The agent narrowed those sentences. Who decided. The agent.

### 2025 MDO

The committed spike prints `mdo_rows_2025_12_03_sp20 0` for one settlement period. That line does not include the response body, and it is not an all-period scan. A later fetch saved the bodies in `scratch/spike/output/mdo-probes/`.

Three `datasets/MDO` calls, for 2025-12-03 period 20, 2025-11-12 period 32, and 2025-01-08 period 32, each returned `{"data":[]}`. The dynamic-parameters call for 2025-12-03 period 20, datasets MDO and MDB, returned an empty `data` array and named both datasets in `metadata`. The same MDO call for 2026-11-18 period 32 returned 942 rows. That body is 273410 bytes and is not committed.

Calendar 2025 is not shown to be empty. The first sequence still uses November 2026, because that is the month the spike scanned. Searching 2025 another way stays Wail-pending.

### Cost sign

Both stdout files print the same `net_gbp` figures and the same `sign_note`. That shows the two programs used one formula. It does not show the NESO appendix. The sign reading is from the consultation PDF, document 389366, appendix pages 26 and 28. Page 26 describes bid price times accepted bid volume, plus the same volume at the weighted-average accepted-offer price for that half-hour. Page 28 says the bid component is typically a negative cost that offsets replacement. Those two sentences are in `scratch/spike/output/neso-appendix-cost.txt`.

### Confirmed loops

`loops_confirmed 0` is a fixed print. The scripts have no branch that can print another number. The measured counts are `repeated_bid_pairs_within_3h` 147, 125, and 134. Those counts are pairs of system bids.

### Third loop step

The graft list above now records this. The arena sketch's third step carried a day-ahead window and `constraintStillRelevant: true`. `docs/types.md` puts a further system bid in that position and leaves the window off.

### Audit result

The types row in `.audit/design-pass.tsv` called the contract settled and marked the result `open`. The contract is written and waiting on Wail. A later audit row says that.

## 2026-11-26 Type sketch C arrived after the pick

Decision. The contract keeps the earlier pick. Two details from the later sketch are now in `docs/types.md`. `submittedAt` uses `SubmissionTime`, a different brand from a profile `Instant`. The parser rejects a period index above `periodsInDay`, without a handwritten union of period numbers 1 through 50.

Options considered.

- The sketch from `grok-4.7-high-fast`, written after the pick. It agrees on the proxy label, the split between a public PN and a timestamped FPN rise, pricing only a confirmed loop, estimate money, and rule 3A as the only replay argument.
- Putting that sketch's day-ahead window and `constraintStillRelevant: true` back on the third loop step. Left off. A day-ahead half-hour still does not show that the constraint was relevant.
- Allowing only `unknown` for the ancillary flag. Left as is. The MVP parser returns `unknown`. `held` and `notHeld` stay in the contract for a later source.
- Acceptance ids as strings. Left as numbers, matching the Elexon payload.

Evidence. The sketch was read after it landed. The brand change is in `docs/types.md`.

Who decided. The agent. Wail still reviews the contract before implementation.

## 2026-11-26 Type sketch A arrived last

Decision. The contract stands. The last sketch agrees on the proxy label, a public PN with no submission time, estimate money, and rule 3A as the only replay argument.

Left as already decided.

- Period numbers stay a branded index. The parser rejects an index above `periodsInDay`. The sketch writes periods 1 through 50 as a union. The contract keeps the shorter form.
- `kind: "constraintUnitProxy"` is the proxy label. A field fixed at `officialPublicMap: false` adds no fact.
- The third loop step has a further system bid. It has no day-ahead window and no `constraintStillRelevant` flag.
- `detectLoops` stays a batch over the day's bids. A confirmed finding already requires `TimestampedFpnRise`, so a public PN cannot fill that variant.
- The ancillary flag can be `held` or `notHeld` when a later source exists. The MVP parser returns `unknown`.

Evidence. The sketch was read from the arena output after it landed. `docs/types.md` is unchanged by this read.

Who decided. The agent. Wail still reviews the contract before implementation.

## 2026-11-29 Open PN revision times

Decision. Every soFlag bid-down in this spike stays `still_untimeable`. The public IRIS archive publishes one PN file per half-hour, and the row has no submission time. A PN change cannot be ordered against the acceptance. Confirmed loops stay blocked.

Options considered.

- Live IRIS over AMQP. The page at https://bmrs.elexon.co.uk/iris says create an Insights Solution account, request client credentials, then enter them in a message client. The BSC page says those credentials are a queue name, a client ID, and a client secret. The client README says the secret expires after 2 years, and the page says to save it because it is shown once. The same sources name service bus namespace `elexon-insights-iris` and tenant ID `4203b7a0-7773-4de5-b830-8b263a20426e`. They do not ask for an API key, a Service Bus connection string, or a client certificate. This run did not register. Queue messages have a time-to-live of 3 days, and inactive queues are deleted after 60 days. A client opened on 2026-11-29 cannot pull 16, 18, or 22 November from the queue. An unauthenticated GET of `https://elexon-insights-iris.servicebus.windows.net/$Resources/Queues` returned 401.
- The IRIS archive at `https://archive.data.elexon.co.uk/iris-archive`. The archive note says it keeps a carbon copy of every JSON message sent to IRIS, and that reading it needs no authentication. The spike listed PN blobs with an anonymous GET. Each response was HTTP 200. `UploadTime` is the time the file was uploaded. The PN JSON keys are `dataset`, `settlementDate`, `settlementPeriod`, `timeFrom`, `timeTo`, `levelFrom`, `levelTo`, `nationalGridBmUnit`, and `bmUnit`.
- The Insights `datasets/PN` API. It returns those same keys. That is why `PublicPn` has no `submittedAt`.
- One QPN blob and one BOD blob from the archive for 2026-11-18 12:00Z to 13:00Z. QPN uses the PN keys. BOD adds `bid`, `offer`, and `pairId`. Neither has a notification time.
- MELS and MILS from `datasets/MELS/stream` and `datasets/MILS/stream`. Both rows carry `notificationTime` and `notificationSequence`. Five bid-downs for `2__PFLEX002` on 2026-11-18, acceptances 16515, 16516, 16517, 16518, and 16519, have MEL notices at 2026-11-18T17:25:21Z and 2026-11-18T17:25:22Z inside the next 3 hours. That orders a MEL submission. It leaves the PN class `still_untimeable`. MILS notices in those windows were 0.
- NESO package `obp-non-bm-physical-notifications`, resource `dfe1d229-e973-43c6-b5eb-c28ad59d7136`. The sample row fields are `_id`, `Data`, `Unit ID`, `Time From`, `Level From`, `Time To`, and `Level To`. There is no notification time. National Grid ids `AG-HAB01P`, `AG-PFLX02`, and `ARBRB-1` match 0 rows.

Evidence. `node --experimental-strip-types scratch/spike/ts/pn-time.ts` on 2026-11-29. Exit 0. Elapsed 35.1s. HTTP requests 348. Stdout is `scratch/spike/output/pn-time.txt`.

The run covers 2026-11-16, 2026-11-18, and 2026-11-22 for `2__PFLEX002`, `E_ARBRB-1`, and `V__PHABI010`. PN blobs 168. Filename slots 168. Slots with two files 0. `UploadTime` minus the filename stamp is 29 to 412 seconds. The 412 second gap is a late single file, because no slot has a second file. Files that cover two settlement periods: 0. PN keys that look like a submission time: none.

soFlag acceptances 82. Of those, 80 sit below the published PN. `class_confirmed_loop` 0. `class_not_a_loop` 0. `class_still_untimeable` 80. The verdict line is `fail`. Acceptance `E_ARBRB-1` 27575 at 2026-11-18T15:28:00Z is one of those 80. Its next PN file is `data/PN/PN_202611181530_57830.json`, uploaded 2026-11-18T15:30:51Z, and that period has no earlier blob.

A later unauthenticated check found no `FPN` dataset. `prefix=data/FPN/` listed no blobs. On 15 November the archive listed 48 PN names, sequences 57655 through 57702, with no gaps. The 1 November 00:00 name is sequence 56983 and the 29 November 00:01 name is sequence 58327. That spacing is 48 steps a day between those endpoints. There is still one PN blob per half hour, and the JSON still has no submission field.

Who decided. Pending Wail.

Wail-pending. Say if a MEL `notificationTime` should stand in for the PN submission time. This entry leaves that as a different dataset. Say if you want an IRIS account anyway. The archive body is the message a live client would have stored.

## 2026-11-29 MVP loops are unconfirmed estimates

Decision. MVP loops are unconfirmed estimates from repeated system bid-downs; confirmed loops wait on IRIS capture; decided by Wail 2026-11-29.

Options considered.

- Build the MVP on repeated system bid-downs. Every loop is unconfirmed. Every cost is an estimate.
- Wait for Elexon IRIS timestamps before any loop or cost code.

Evidence. The PN timestamp spike merged in pull request 4 from branch `cursor/pn-timestamp-spike-e85f`. It found no open source that times physical-notification changes. Wail will register for Elexon IRIS to capture timestamps going forward. That capture is a later pull request.

Who decided. Wail, 2026-11-29.

## 2026-11-29 Unconfirmed loops use the system-bid estimate

Decision. An MVP loop is a repeated system bid-down. Public PN data has no submission time, so the finding is `unconfirmed`. `priceSystemBid` prices it, and the result kind stays `systemBidCostEstimate`. `attributeLoopCost` still accepts only `kind: "confirmed"`. A confirmed loop waits until IRIS captures a PN submission time.

Options considered.

- A new cost kind for an unconfirmed loop. The plan's live check requires the label `systemBidCostEstimate`, so this lost.
- A `further` field on the `unconfirmed` variant. The existing variant already carries the earlier bid. The later bid is the detection rule.
- Passing an `unconfirmed` finding to `attributeLoopCost`. The contract forbids that call.

Repeated means two `SystemBid` values for the same unit where the later value has a greater `acceptedAt`, or the same `acceptedAt` and a greater acceptance id. The finding is the earlier bid. The caller passes one settlement day's bids, and that day is the window. The spike's 3 hour, 6 hour, and 12 hour pair counts stay measurements.

The appendix cost is an estimate. The bid component is the sum of bid price times signed pair volume. Replacement is the half-hour megawatt-hour-weighted average accepted offer price times the magnitude of `SystemBid.volumeMwh`. Net is those two sums. No priced accepted-offer volume returns `missingOfferPrice`.

Who decided. Wail, 2026-11-29, required unconfirmed estimates and the IRIS wait. The agent kept the function signatures and chose the same-day order above.

## 2026-11-29 No IRIS capture

Decision. There will be no IRIS capture. Loops stay unconfirmed estimates. Decided by Wail.

The same-day entries above leave a confirmed loop waiting on an IRIS capture of PN submission time. This entry is the later choice. Capture is skipped.

Options considered.

- Continuous PN capture.
- MELS and MILS capture.
- Skip. This is the choice.

Evidence. A read-only live peek of Wail's IRIS queue, from 17:18 to 17:38 GMT on 29 November 2026, saw 3928 messages. PN arrives as one file per half-hour at gate closure. One file is `PN_202611291730_58362.json`, with 2842 rows, covering settlement period 38 only. The rows have no publish time and no submission time. Ordering a PN revision against an acceptance, from IRIS or from the public archive, comes down to whether that period's gate closure is after `acceptanceTime`. BOALF carries `acceptanceTime` to the minute. MELS and MILS carry `notificationTime` for limits. A PN row still has no submission time. IRIS needs AMQP over WebSockets on port 443. A raw capture would be about 0.8 GB a day.

Who decided. Wail, 2026-11-29.

## 2026-11-29 INDGEN and INDDEM jumps stay a later spike

Decision. A later spike may test whether INDGEN and INDDEM boundary jumps, using `publishTime` on each half-hour, line up with a re-sell between two bid-downs of a known unconfirmed loop on 2026-11-18. That lineup would be a supporting hint only. It would not confirm that a loop occurred. This change does not run that spike. Work stays on estimates.

Options considered.

- Run the spike now and treat a lineup as confirmation. Rejected. Public PN still has no submission time, so a loop stays unconfirmed.
- Drop the idea. Wail asked to keep it as a possible follow-up and continue on estimates.

Evidence. The unconfirmed-loop decision on 2026-11-29. The day-ahead type has no active-constraint flag.

Who decided. Wail, 2026-11-29.

## 2026-11-29 Rule 3A delta is zero after the reorder

Decision. `replay3A` builds the observed marked-bid order and the 3A order. Both sequences keep the same bids. `SystemBid` has volume and no price, and the function is not given a constraint requirement, so the supported pound totals are 0. `observedGbp`, `replayedGbp`, and `deltaGbp` are 0 after that reorder. A non-storage mark for a unit stays in force if a later mark for the same unit and group says storage. The live page passes an empty mark list. NESO JSON is parsed in `src/app/neso.ts`. `replay3A` does not grow an extra field.

Options considered.

- Treat signed volume, a rank, or a weighted index as pounds. Rejected. Those are not money, and the type is `GbpEstimate`.
- Drop storage bids when non-storage volume looks large enough. Rejected. The inputs have no constraint requirement, so there is no basis to drop them.
- Attach the day-ahead row to `Counterfactual3A`. Rejected. Limit and flow are measurements on the panel, not a 3A outcome.
- Use 0 as the `notApplied` stand-in. Rejected. `notApplied` has no pound fields.

Evidence. `docs/types.md` counterfactual section. NESO option 3A in document 389366, which still uses storage when non-storage volume is short. Datastore resource `38a18ec1-9e40-465d-93fb-301e80fd1352`, `_id` 768532, `Limit_MW` 3350 and `Flow_MW` `"3087"`.

Who decided. The agent, for this implementation.
