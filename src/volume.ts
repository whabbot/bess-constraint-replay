import {
  type Acceptance,
  type AcceptanceId,
  type ComputedBidVolume,
  type Instant,
  type MwPoint,
  type PublicPn,
  type SettlementDate,
  type SettlementPeriod,
  instant,
  signedMwh,
} from "./domain.ts";

type Segment = {
  readonly start: number;
  readonly end: number;
  readonly left: number;
  readonly right: number;
};

type StackedAcceptance = {
  readonly id: AcceptanceId;
  readonly time: number;
  readonly segs: readonly Segment[];
  readonly start: number;
  readonly end: number;
};

export type BidEnergy = {
  readonly acceptanceId: AcceptanceId;
  readonly bidMwh: number;
  readonly netMwh: number;
};

function lastSunday(year: number, month: number): number {
  const firstOfNext =
    month === 12 ? new Date(Date.UTC(year + 1, 0, 1)) : new Date(Date.UTC(year, month, 1));
  const cursor = new Date(firstOfNext.getTime() - 86_400_000);
  while (cursor.getUTCDay() !== 0) cursor.setUTCDate(cursor.getUTCDate() - 1);
  return cursor.getUTCDate();
}

function londonOffsetHours(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const start = Date.UTC(year, 2, lastSunday(year, 3), 1);
  const end = Date.UTC(year, 9, lastSunday(year, 10), 1);
  if (ms >= start && ms < end) return 1;
  return 0;
}

export function settlementMidnightMs(date: SettlementDate): number {
  const [year, month, day] = date.split("-").map(Number);
  const noon = Date.UTC(year, month - 1, day, 12);
  const offset = londonOffsetHours(noon);
  return Date.UTC(year, month - 1, day) - offset * 3_600_000;
}

export function periodInterval(period: SettlementPeriod): { readonly start: Instant; readonly end: Instant } {
  const startMs = settlementMidnightMs(period.day.date) + 30 * 60 * 1000 * (period.index - 1);
  return {
    start: instant(new Date(startMs).toISOString()),
    end: instant(new Date(startMs + 30 * 60 * 1000).toISOString()),
  };
}

function profileSegments(points: readonly MwPoint[]): Segment[] {
  const segs: Segment[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const left = points[i];
    const right = points[i + 1];
    if (left === undefined || right === undefined) continue;
    const start = Date.parse(left.at);
    const end = Date.parse(right.at);
    if (end <= start) continue;
    segs.push({ start, end, left: left.mw, right: right.mw });
  }
  segs.sort((a, b) => a.start - b.start || a.end - b.end);
  return segs;
}

function levelAt(segs: readonly Segment[], moment: number): number | null {
  for (const seg of segs) {
    if (seg.start <= moment && moment <= seg.end) {
      if (seg.end === seg.start) return seg.left;
      const frac = (moment - seg.start) / (seg.end - seg.start);
      return seg.left + (seg.right - seg.left) * frac;
    }
  }
  return null;
}

function operativeLevel(
  accs: readonly StackedAcceptance[],
  index: number,
  moment: number,
  pnSegs: readonly Segment[],
): number {
  let chosen: number | null = null;
  for (const earlier of accs.slice(0, index)) {
    if (earlier.start <= moment && moment <= earlier.end) {
      const level = levelAt(earlier.segs, moment);
      if (level !== null) chosen = level;
    }
  }
  if (chosen === null) {
    const fpn = levelAt(pnSegs, moment);
    return fpn === null ? 0 : fpn;
  }
  return chosen;
}

function integrate(
  accs: readonly StackedAcceptance[],
  index: number,
  pnSegs: readonly Segment[],
  spStart: number,
  spEnd: number,
): { bid: number; net: number } {
  const acc = accs[index];
  if (acc === undefined) throw new Error("missing acceptance");
  const left = Math.max(acc.start, spStart);
  const right = Math.min(acc.end, spEnd);
  if (right <= left) return { bid: 0, net: 0 };
  const knots = new Set<number>([left, right]);
  const sources = [acc.segs, pnSegs, ...accs.slice(0, index).map((earlier) => earlier.segs)];
  for (const segs of sources) {
    for (const seg of segs) {
      if (left < seg.start && seg.start < right) knots.add(seg.start);
      if (left < seg.end && seg.end < right) knots.add(seg.end);
    }
  }
  const times = [...knots].sort((a, b) => a - b);
  let bid = 0;
  let net = 0;
  for (let i = 0; i < times.length - 1; i += 1) {
    const t0 = times[i];
    const t1 = times[i + 1];
    if (t0 === undefined || t1 === undefined) continue;
    const mid = t0 + (t1 - t0) / 2;
    const newLevel = levelAt(acc.segs, mid);
    if (newLevel === null) continue;
    const delta = newLevel - operativeLevel(accs, index, mid, pnSegs);
    const mwh = (delta * (t1 - t0)) / 3_600_000;
    net += mwh;
    if (mwh < 0) bid += mwh;
  }
  return { bid, net };
}

function stack(input: {
  readonly acceptances: readonly Acceptance[];
  readonly publicPn: PublicPn;
  readonly period: SettlementPeriod;
}): { readonly accs: StackedAcceptance[]; readonly pnSegs: Segment[]; readonly start: number; readonly end: number } {
  if (input.period.day.periodsInDay !== 48) throw new Error("clock-change settlement days are refused");
  const start = settlementMidnightMs(input.period.day.date) + 30 * 60 * 1000 * (input.period.index - 1);
  const accs = input.acceptances.map((acc) => {
    const segs = profileSegments(acc.profile);
    return {
      id: acc.id,
      time: Date.parse(acc.acceptedAt),
      segs,
      start: segs.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...segs.map((seg) => seg.start)),
      end: segs.length === 0 ? Number.NEGATIVE_INFINITY : Math.max(...segs.map((seg) => seg.end)),
    };
  });
  accs.sort((a, b) => a.time - b.time || a.id - b.id);
  return { accs, pnSegs: profileSegments(input.publicPn.points), start, end: start + 30 * 60 * 1000 };
}

// BOAV bid totalVolumeAccepted is the sum of negative slices. A period can also contain offer slices.
export function acceptanceBidEnergy(input: {
  readonly acceptances: readonly Acceptance[];
  readonly publicPn: PublicPn;
  readonly period: SettlementPeriod;
}): readonly BidEnergy[] {
  const stacked = stack(input);
  return stacked.accs.map((acc, index) => {
    const energy = integrate(stacked.accs, index, stacked.pnSegs, stacked.start, stacked.end);
    return { acceptanceId: acc.id, bidMwh: energy.bid, netMwh: energy.net };
  });
}

export function settleBidVolume(input: {
  readonly acceptances: readonly Acceptance[];
  readonly publicPn: PublicPn;
  readonly period: SettlementPeriod;
}): readonly ComputedBidVolume[] {
  return acceptanceBidEnergy(input).map((row) => ({
    acceptanceId: row.acceptanceId,
    period: input.period,
    volumeMwh: signedMwh(row.bidMwh),
  }));
}
