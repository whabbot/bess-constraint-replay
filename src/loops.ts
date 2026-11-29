import {
  type Acceptance,
  type AcceptanceId,
  type ElexonBmUnitId,
  type LoopFinding,
  type PeriodIndex,
  type PublicPn,
  type SettlementDay,
  type SystemBid,
  type TimestampedFpnRise,
  nonPositiveMwh,
  settlementPeriod,
} from "./domain.ts";

export function systemBidsFromVolumes(input: {
  readonly day: SettlementDay;
  readonly unit: ElexonBmUnitId;
  readonly acceptances: readonly Acceptance[];
  readonly published: readonly {
    readonly acceptanceId: AcceptanceId;
    readonly settlementPeriod: PeriodIndex;
    readonly volumeMwh: number;
  }[];
}): readonly SystemBid[] {
  const byId = new Map(input.acceptances.map((row) => [row.id, row]));
  const bids: SystemBid[] = [];
  for (const row of input.published) {
    if (!(row.volumeMwh < 0)) continue;
    const found = byId.get(row.acceptanceId);
    if (found === undefined) throw new Error(`missing acceptance ${row.acceptanceId}`);
    if (!found.so) continue;
    bids.push({
      kind: "systemBid",
      acceptanceId: found.id,
      acceptedAt: found.acceptedAt,
      unit: input.unit,
      period: settlementPeriod(input.day, row.settlementPeriod),
      volumeMwh: nonPositiveMwh(row.volumeMwh),
    });
  }
  return bids;
}

function atMs(value: string): number {
  return Date.parse(value);
}

function compareBids(left: SystemBid, right: SystemBid): number {
  const time = atMs(left.acceptedAt) - atMs(right.acceptedAt);
  if (time !== 0) return time;
  if (left.acceptanceId !== right.acceptanceId) return left.acceptanceId - right.acceptanceId;
  return left.period.index - right.period.index;
}

function isLater(earlier: SystemBid, candidate: SystemBid): boolean {
  const time = atMs(candidate.acceptedAt) - atMs(earlier.acceptedAt);
  if (time !== 0) return time > 0;
  return candidate.acceptanceId > earlier.acceptanceId;
}

function isEarlierBid(candidate: SystemBid, current: SystemBid): boolean {
  if (isLater(candidate, current)) return true;
  if (isLater(current, candidate)) return false;
  return candidate.period.index < current.period.index;
}

function earliestRise(
  rises: readonly TimestampedFpnRise[],
  afterMs: number,
  beforeMs: number | null,
): TimestampedFpnRise | undefined {
  let chosen: TimestampedFpnRise | undefined;
  let chosenMs = Number.POSITIVE_INFINITY;
  for (const rise of rises) {
    const submittedMs = atMs(rise.submittedAt);
    if (submittedMs <= afterMs) continue;
    if (beforeMs !== null && submittedMs >= beforeMs) continue;
    if (submittedMs < chosenMs) {
      chosen = rise;
      chosenMs = submittedMs;
    }
  }
  return chosen;
}

export function detectLoops(input: {
  readonly bids: readonly SystemBid[];
  readonly publicPns: readonly PublicPn[];
  readonly timestampedRises: readonly TimestampedFpnRise[];
}): readonly LoopFinding[] {
  const risesByUnit = new Map<string, TimestampedFpnRise[]>();
  for (const rise of input.timestampedRises) {
    const list = risesByUnit.get(rise.unit) ?? [];
    list.push(rise);
    risesByUnit.set(rise.unit, list);
  }
  const bidsByUnit = new Map<string, SystemBid[]>();
  for (const bid of input.bids) {
    const list = bidsByUnit.get(bid.unit) ?? [];
    list.push(bid);
    bidsByUnit.set(bid.unit, list);
  }
  const findings: LoopFinding[] = [];
  for (const [unit, bids] of bidsByUnit) {
    const ordered = [...bids].sort(compareBids);
    const rises = risesByUnit.get(unit) ?? [];
    for (const bid of ordered) {
      let further: SystemBid | undefined;
      for (const candidate of ordered) {
        if (!isLater(bid, candidate)) continue;
        if (further === undefined || isEarlierBid(candidate, further)) further = candidate;
      }
      const bidMs = atMs(bid.acceptedAt);
      if (further === undefined) {
        const rise = earliestRise(rises, bidMs, null);
        if (rise !== undefined) findings.push({ kind: "pnWithoutFurtherAction", bid, fpn: rise });
        continue;
      }
      const between = earliestRise(rises, bidMs, atMs(further.acceptedAt));
      if (between !== undefined) {
        findings.push({ kind: "confirmed", bid, fpn: between, further });
      } else {
        findings.push({ kind: "unconfirmed", reason: "noPnSubmissionTimestamp", bid });
      }
    }
  }
  findings.sort((left, right) => compareBids(left.bid, right.bid));
  return findings;
}
