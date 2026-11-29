export type Brand<T, B extends string> = T & { readonly __brand: B };

function brand<T, B extends string>(value: T): Brand<T, B> {
  return value as Brand<T, B>;
}

export type Instant = Brand<string, "Instant">;
export type SubmissionTime = Brand<string, "SubmissionTime">;
export type SettlementDate = Brand<string, "SettlementDate">;
export type PeriodIndex = Brand<number, "PeriodIndex">;
export type ElexonBmUnitId = Brand<string, "ElexonBmUnitId">;
export type NationalGridBmUnitId = Brand<string, "NationalGridBmUnitId">;
export type Megawatt = Brand<number, "Megawatt">;
export type SignedMwh = Brand<number, "SignedMwh">;
export type NonPositiveMwh = Brand<number, "NonPositiveMwh">;
export type NonNegativeMwh = Brand<number, "NonNegativeMwh">;
export type GbpPerMwh = Brand<number, "GbpPerMwh">;
export type GbpEstimate = Brand<number, "GbpEstimate">;
export type AcceptanceId = Brand<number, "AcceptanceId">;
export type ConstraintGroupName = Brand<string, "ConstraintGroupName">;

export type SettlementDay = {
  readonly date: SettlementDate;
  readonly periodsInDay: 46 | 48 | 50;
};

export type SettlementPeriod = {
  readonly day: SettlementDay;
  readonly index: PeriodIndex;
  readonly durationMinutes: 30;
};

export type GspGroupId = "_N" | "_P" | Brand<string, "OtherGsp">;

export type BmUnit = {
  readonly elexonId: ElexonBmUnitId;
  readonly nationalGridId: NationalGridBmUnitId;
  readonly gspGroupId: GspGroupId;
  readonly fuelType: string | null;
  readonly name: string;
};

export type MaxDeliveryKind = "MDO" | "MDB";

export type MaxDeliverySubmission = {
  readonly unit: ElexonBmUnitId;
  readonly kind: MaxDeliveryKind;
  readonly day: SettlementDate;
};

export type ConstraintUnitProxy = {
  readonly kind: "constraintUnitProxy";
  readonly unit: BmUnit;
  readonly gspGroupId: "_N" | "_P";
  readonly submitted: "MDO" | "MDB" | "both";
};

export type MwPoint = { readonly at: Instant; readonly mw: Megawatt };

export type Acceptance = {
  readonly id: AcceptanceId;
  readonly acceptedAt: Instant;
  readonly so: boolean;
  readonly stor: boolean;
  readonly rr: boolean;
  readonly deemed: boolean;
  readonly amended: boolean;
  readonly profile: readonly [MwPoint, MwPoint, ...MwPoint[]];
};

export type SystemBid = {
  readonly kind: "systemBid";
  readonly acceptanceId: AcceptanceId;
  readonly acceptedAt: Instant;
  readonly unit: ElexonBmUnitId;
  readonly period: SettlementPeriod;
  readonly volumeMwh: NonPositiveMwh;
};

export type ComputedBidVolume = {
  readonly acceptanceId: AcceptanceId;
  readonly period: SettlementPeriod;
  readonly volumeMwh: SignedMwh;
};

export type PublishedBidVolume = {
  readonly source: "BOAV.totalVolumeAccepted";
  readonly acceptanceId: AcceptanceId;
  readonly period: SettlementPeriod;
  readonly volumeMwh: SignedMwh;
};

export type PublicPn = {
  readonly kind: "publicPn";
  readonly unit: ElexonBmUnitId;
  readonly points: readonly [MwPoint, ...MwPoint[]];
};

export type TimestampedFpnRise = {
  readonly kind: "timestampedFpnRise";
  readonly unit: ElexonBmUnitId;
  readonly submittedAt: SubmissionTime;
  readonly points: readonly [MwPoint, ...MwPoint[]];
  readonly riseMw: Megawatt;
};

export type DayAheadConstraintHalfHour = {
  readonly group: ConstraintGroupName;
  readonly at: Instant;
  readonly limitMw: Megawatt;
  readonly flowMw: Megawatt;
};

export type MarkedMembership = {
  readonly unit: ElexonBmUnitId;
  readonly group: ConstraintGroupName;
  readonly role: "storage" | "nonStorage";
};

export type LoopFinding =
  | {
      readonly kind: "confirmed";
      readonly bid: SystemBid;
      readonly fpn: TimestampedFpnRise;
      readonly further: SystemBid;
    }
  | {
      readonly kind: "pnWithoutFurtherAction";
      readonly bid: SystemBid;
      readonly fpn: TimestampedFpnRise;
    }
  | {
      readonly kind: "unconfirmed";
      readonly reason: "noPnSubmissionTimestamp";
      readonly bid: SystemBid;
    };

export type SystemBidCostEstimate = {
  readonly kind: "systemBidCostEstimate";
  readonly bid: SystemBid;
  readonly bidComponentGbp: GbpEstimate;
  readonly replacementGbp: GbpEstimate;
  readonly netGbp: GbpEstimate;
};

export type MissingOfferPrice = {
  readonly kind: "missingOfferPrice";
  readonly period: SettlementPeriod;
};

export type LoopCostEstimate = {
  readonly kind: "loopCostEstimate";
  readonly finding: Extract<LoopFinding, { kind: "confirmed" }>;
  readonly netGbp: GbpEstimate;
};

export type NegativeService = "dcLow" | "dmLow" | "drLow" | "negativeQuickReserve";

export type AncillaryFlag =
  | { readonly kind: "unknown"; readonly reason: "publicDataGap" }
  | { readonly kind: "held"; readonly service: NegativeService }
  | { readonly kind: "notHeld" };

export type Rule3A = { readonly kind: "3A" };

export type Counterfactual3A =
  | { readonly kind: "notApplied"; readonly reason: "noMarkedNonStorageActions" }
  | {
      readonly kind: "replayed";
      readonly observedGbp: GbpEstimate;
      readonly replayedGbp: GbpEstimate;
      readonly deltaGbp: GbpEstimate;
    };

function finiteNumber(value: number): number {
  if (!Number.isFinite(value)) throw new Error("bad number");
  return value;
}

function timestamp(value: string): string {
  if (!value.includes("T") || !Number.isFinite(Date.parse(value))) throw new Error(`bad instant ${value}`);
  return value;
}

function requiredText(value: string): string {
  if (value.length === 0) throw new Error("empty text");
  return value;
}

export function settlementDate(value: string): SettlementDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`bad settlement date ${value}`);
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new Error(`bad settlement date ${value}`);
  }
  return brand(value);
}

export function instant(value: string): Instant {
  return brand(timestamp(value));
}

export function submissionTime(value: string): SubmissionTime {
  return brand(timestamp(value));
}

export function periodIndex(value: number): PeriodIndex {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("bad period index");
  return brand(value);
}

export function elexonBmUnitId(value: string): ElexonBmUnitId {
  return brand(requiredText(value));
}

export function nationalGridBmUnitId(value: string): NationalGridBmUnitId {
  return brand(requiredText(value));
}

export function constraintGroupName(value: string): ConstraintGroupName {
  return brand(requiredText(value));
}

export function megawatt(value: number): Megawatt {
  return brand(finiteNumber(value));
}

export function signedMwh(value: number): SignedMwh {
  return brand(finiteNumber(value));
}

export function nonPositiveMwh(value: number): NonPositiveMwh {
  if (finiteNumber(value) > 0) throw new Error("positive bid volume");
  return brand(value);
}

export function nonNegativeMwh(value: number): NonNegativeMwh {
  if (finiteNumber(value) < 0) throw new Error("negative offer volume");
  return brand(value);
}

export function gbpPerMwh(value: number): GbpPerMwh {
  return brand(finiteNumber(value));
}

export function gbpEstimate(value: number): GbpEstimate {
  return brand(finiteNumber(value));
}

export function acceptanceId(value: number): AcceptanceId {
  if (!Number.isSafeInteger(value)) throw new Error("bad acceptance id");
  return brand(value);
}

export function gspGroupId(value: string): GspGroupId {
  if (value === "_N" || value === "_P") return value;
  if (value.length === 0) throw new Error("empty gsp");
  return brand(value);
}

export function settlementDay(date: SettlementDate, periodsInDay: 46 | 48 | 50): SettlementDay {
  return { date, periodsInDay };
}

export function settlementPeriod(day: SettlementDay, index: PeriodIndex): SettlementPeriod {
  if (index > day.periodsInDay) throw new Error("period past end of day");
  return { day, index, durationMinutes: 30 };
}

export function mwPoint(at: Instant, mw: Megawatt): MwPoint {
  return { at, mw };
}

export function acceptance(input: {
  readonly id: AcceptanceId;
  readonly acceptedAt: Instant;
  readonly so: boolean;
  readonly stor: boolean;
  readonly rr: boolean;
  readonly deemed: boolean;
  readonly amended: boolean;
  readonly profile: readonly MwPoint[];
}): Acceptance {
  const first = input.profile[0];
  const second = input.profile[1];
  if (first === undefined || second === undefined) throw new Error("acceptance profile needs two points");
  return {
    id: input.id,
    acceptedAt: input.acceptedAt,
    so: input.so,
    stor: input.stor,
    rr: input.rr,
    deemed: input.deemed,
    amended: input.amended,
    profile: [first, second, ...input.profile.slice(2)],
  };
}

export function publicPn(input: {
  readonly unit: ElexonBmUnitId;
  readonly points: readonly MwPoint[];
}): PublicPn {
  const first = input.points[0];
  if (first === undefined) throw new Error("public PN needs a point");
  return { kind: "publicPn", unit: input.unit, points: [first, ...input.points.slice(1)] };
}
