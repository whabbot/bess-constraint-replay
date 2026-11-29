import {
  type Acceptance,
  type AcceptanceId,
  type ElexonBmUnitId,
  type NationalGridBmUnitId,
  type PeriodIndex,
  type PublicPn,
  type SettlementDay,
  acceptance,
  acceptanceId,
  elexonBmUnitId,
  instant,
  megawatt,
  mwPoint,
  nationalGridBmUnitId,
  periodIndex,
  publicPn,
  settlementDate,
  settlementDay,
} from "./domain.ts";

export type FixtureUnit = {
  readonly elexonId: ElexonBmUnitId;
  readonly nationalGridId: NationalGridBmUnitId;
  readonly gspGroupId: "_N" | "_P";
  readonly fuelType: string | null;
  readonly name: string;
  readonly publicPn: PublicPn;
  readonly acceptances: readonly Acceptance[];
  readonly published: readonly {
    readonly acceptanceId: AcceptanceId;
    readonly settlementPeriod: PeriodIndex;
    readonly volumeMwh: number;
  }[];
};

export type VolumeFixture = {
  readonly day: SettlementDay;
  readonly units: readonly FixtureUnit[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`bad fixture ${label}`);
  return value;
}

function flag(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`bad fixture ${label}`);
  return value;
}

function finite(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`bad fixture ${label}`);
  return value;
}

function pointsOf(value: unknown, label: string): { at: string; mw: number }[] {
  if (!Array.isArray(value)) throw new Error(`bad fixture ${label}`);
  return value.map((point) => {
    if (!isRecord(point)) throw new Error(`bad fixture ${label}`);
    return { at: text(point.at, `${label} time`), mw: finite(point.mw, `${label} mw`) };
  });
}

function parseUnit(value: unknown): FixtureUnit {
  if (!isRecord(value)) throw new Error("bad fixture unit");
  const elexonId = elexonBmUnitId(text(value.elexonId, "elexon id"));
  const gsp = value.gspGroupId;
  if (gsp !== "_N" && gsp !== "_P") throw new Error("bad fixture gsp");
  const fuel = value.fuelType;
  if (fuel !== null && typeof fuel !== "string") throw new Error("bad fixture fuel");
  if (!isRecord(value.publicPn)) throw new Error("bad fixture PN");
  const pnPoints = pointsOf(value.publicPn.points, "PN point");
  if (!Array.isArray(value.acceptances) || !Array.isArray(value.published)) {
    throw new Error("bad fixture unit lists");
  }
  return {
    elexonId,
    nationalGridId: nationalGridBmUnitId(text(value.nationalGridId, "national grid id")),
    gspGroupId: gsp,
    fuelType: fuel,
    name: text(value.name, "name"),
    publicPn: publicPn({
      unit: elexonId,
      points: pnPoints.map((point) => mwPoint(instant(point.at), megawatt(point.mw))),
    }),
    acceptances: value.acceptances.map((row) => {
      if (!isRecord(row)) throw new Error("bad fixture acceptance");
      const profile = pointsOf(row.profile, "profile point");
      return acceptance({
        id: acceptanceId(finite(row.id, "acceptance id")),
        acceptedAt: instant(text(row.acceptedAt, "accepted at")),
        so: flag(row.so, "so"),
        stor: flag(row.stor, "stor"),
        rr: flag(row.rr, "rr"),
        deemed: flag(row.deemed, "deemed"),
        amended: flag(row.amended, "amended"),
        profile: profile.map((point) => mwPoint(instant(point.at), megawatt(point.mw))),
      });
    }),
    published: value.published.map((row) => {
      if (!isRecord(row)) throw new Error("bad fixture published row");
      return {
        acceptanceId: acceptanceId(finite(row.acceptanceId, "published acceptance")),
        settlementPeriod: periodIndex(finite(row.settlementPeriod, "published period")),
        volumeMwh: finite(row.volumeMwh, "published volume"),
      };
    }),
  };
}

export function parseVolumeFixture(value: unknown): VolumeFixture {
  if (!isRecord(value)) throw new Error("fixture is not an object");
  const periods = value.periodsInDay;
  if (periods !== 46 && periods !== 48 && periods !== 50) throw new Error("bad fixture day length");
  if (!Array.isArray(value.units)) throw new Error("bad fixture units");
  return {
    day: settlementDay(settlementDate(text(value.settlementDate, "settlement date")), periods),
    units: value.units.map((unit) => parseUnit(unit)),
  };
}
