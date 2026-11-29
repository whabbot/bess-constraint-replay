import {
  type BmUnit,
  type ConstraintUnitProxy,
  type ElexonBmUnitId,
  type GspGroupId,
  type MaxDeliveryKind,
  type MaxDeliverySubmission,
  type SettlementDate,
  elexonBmUnitId,
  gspGroupId,
  nationalGridBmUnitId,
  settlementDate,
} from "./domain.ts";
import { settlementMidnightMs } from "./volume.ts";

export const ELEXON_ORIGIN = "https://data.elexon.co.uk/bmrs/api/v1";

export type ParsedReference = {
  readonly units: readonly BmUnit[];
  readonly byElexon: ReadonlyMap<string, BmUnit>;
  readonly byNg: ReadonlyMap<string, BmUnit>;
};

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return value;
}

function fuelType(value: unknown): string | null {
  return optionalText(value);
}

function isSoFlag(value: unknown): boolean {
  return value === true || value === "true";
}

function deliveryKind(value: unknown): MaxDeliveryKind | null {
  if (value === "MDO" || value === "MDB") return value;
  return null;
}

function scottishGsp(value: GspGroupId): "_N" | "_P" | null {
  if (value === "_N" || value === "_P") return value;
  return null;
}

function submittedLabel(kinds: ReadonlySet<MaxDeliveryKind>): "MDO" | "MDB" | "both" {
  if (kinds.has("MDO") && kinds.has("MDB")) return "both";
  if (kinds.has("MDO")) return "MDO";
  return "MDB";
}

export function nextCalendarDate(date: SettlementDate): SettlementDate {
  const [year, month, day] = date.split("-").map(Number);
  return settlementDate(new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10));
}

export function settlementDatesInclusive(
  from: SettlementDate,
  to: SettlementDate,
): readonly SettlementDate[] {
  if (from > to) throw new Error(`date range ${from} after ${to}`);
  const dates: SettlementDate[] = [];
  let cursor = from;
  while (dates.length < 400) {
    dates.push(cursor);
    if (cursor === to) return dates;
    cursor = nextCalendarDate(cursor);
  }
  throw new Error("date range too long");
}

export function isFortyEightPeriodDay(date: SettlementDate): boolean {
  return settlementMidnightMs(nextCalendarDate(date)) - settlementMidnightMs(date) === 86_400_000;
}

function isoZ(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function referenceUrl(): string {
  return `${ELEXON_ORIGIN}/reference/bmunits/all`;
}

export function referencePath(): string {
  return "reference/bmunits/all.json";
}

export function periodUrl(kind: MaxDeliveryKind, date: SettlementDate, period: number): string {
  return `${ELEXON_ORIGIN}/datasets/${kind}?settlementDate=${date}&settlementPeriod=${period}`;
}

export function periodPath(kind: MaxDeliveryKind, date: SettlementDate, period: number): string {
  return `datasets/${kind}/${date}/${String(period).padStart(2, "0")}.json`;
}

export function boalfUrl(date: SettlementDate): string {
  const from = isoZ(settlementMidnightMs(date));
  const to = isoZ(settlementMidnightMs(nextCalendarDate(date)));
  return `${ELEXON_ORIGIN}/datasets/BOALF?from=${from}&to=${to}`;
}

export function boalfPath(date: SettlementDate): string {
  return `datasets/BOALF/${date}.json`;
}

function referenceRows(payload: unknown): Row[] {
  if (!Array.isArray(payload)) throw new Error("reference body is not an array");
  return payload.filter(isRecord);
}

function dataRows(payload: unknown): Row[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) throw new Error("dataset body has no data array");
  return payload.data.filter(isRecord);
}

function onDay(row: Row, day: SettlementDate): boolean {
  return row.settlementDate === day;
}

export function parseReference(payload: unknown): ParsedReference {
  const byElexon = new Map<string, BmUnit>();
  const byNg = new Map<string, BmUnit>();
  for (const row of referenceRows(payload)) {
    const elexon = optionalText(row.elexonBmUnit);
    const nationalGrid = optionalText(row.nationalGridBmUnit);
    const gspText = optionalText(row.gspGroupId);
    if (elexon === null || nationalGrid === null || gspText === null) continue;
    if (byElexon.has(elexon)) continue;
    const unit: BmUnit = {
      elexonId: elexonBmUnitId(elexon),
      nationalGridId: nationalGridBmUnitId(nationalGrid),
      gspGroupId: gspGroupId(gspText),
      fuelType: fuelType(row.fuelType),
      name: optionalText(row.bmUnitName) ?? elexon,
    };
    byElexon.set(elexon, unit);
    if (!byNg.has(nationalGrid)) byNg.set(nationalGrid, unit);
  }
  return { units: [...byElexon.values()], byElexon, byNg };
}

export function resolveElexon(row: Row, reference: ParsedReference): ElexonBmUnitId | null {
  const bm = optionalText(row.bmUnit);
  if (bm !== null) {
    const byBm = reference.byElexon.get(bm);
    if (byBm !== undefined) return byBm.elexonId;
  }
  const ng = optionalText(row.nationalGridBmUnit);
  if (ng === null) return null;
  const byNg = reference.byNg.get(ng);
  if (byNg === undefined) return null;
  return byNg.elexonId;
}

export function parseMaxDelivery(
  payload: unknown,
  day: SettlementDate,
  reference: ParsedReference,
): readonly MaxDeliverySubmission[] {
  const submissions: MaxDeliverySubmission[] = [];
  for (const row of dataRows(payload)) {
    if (!onDay(row, day)) continue;
    const kind = deliveryKind(row.dataset);
    const unit = resolveElexon(row, reference);
    if (kind === null || unit === null) continue;
    submissions.push({ unit, kind, day });
  }
  return submissions;
}

export function parseSoFlaggedUnits(payload: unknown, day: SettlementDate, reference: ParsedReference): readonly ElexonBmUnitId[] {
  const ids = new Set<ElexonBmUnitId>();
  for (const row of dataRows(payload)) {
    if (!onDay(row, day) || !isSoFlag(row.soFlag)) continue;
    const unit = resolveElexon(row, reference);
    if (unit !== null) ids.add(unit);
  }
  return [...ids];
}

export function selectProxyUnits(input: {
  readonly units: readonly BmUnit[];
  readonly submissions: readonly MaxDeliverySubmission[];
  readonly soFlaggedUnits: readonly ElexonBmUnitId[];
}): readonly ConstraintUnitProxy[] {
  const flagged = new Set<string>(input.soFlaggedUnits);
  const kinds = new Map<string, Set<MaxDeliveryKind>>();
  for (const submission of input.submissions) {
    const set = kinds.get(submission.unit) ?? new Set<MaxDeliveryKind>();
    set.add(submission.kind);
    kinds.set(submission.unit, set);
  }
  const proxies: ConstraintUnitProxy[] = [];
  const seen = new Set<string>();
  for (const unit of input.units) {
    if (seen.has(unit.elexonId)) continue;
    seen.add(unit.elexonId);
    const gsp = scottishGsp(unit.gspGroupId);
    const submitted = kinds.get(unit.elexonId);
    if (gsp === null || submitted === undefined || submitted.size === 0 || !flagged.has(unit.elexonId)) continue;
    proxies.push({
      kind: "constraintUnitProxy",
      unit,
      gspGroupId: gsp,
      submitted: submittedLabel(submitted),
    });
  }
  proxies.sort((left, right) => left.unit.elexonId.localeCompare(right.unit.elexonId));
  return proxies;
}

export function proxiesFromBodies(input: {
  readonly day: SettlementDate;
  readonly reference: unknown;
  readonly mdo: readonly unknown[];
  readonly mdb: readonly unknown[];
  readonly boalf: unknown;
}): readonly ConstraintUnitProxy[] {
  const reference = parseReference(input.reference);
  const submissions = [
    ...input.mdo.flatMap((payload) => parseMaxDelivery(payload, input.day, reference)),
    ...input.mdb.flatMap((payload) => parseMaxDelivery(payload, input.day, reference)),
  ];
  return selectProxyUnits({
    units: reference.units,
    submissions,
    soFlaggedUnits: parseSoFlaggedUnits(input.boalf, input.day, reference),
  });
}

export function idsMissingFromBody(ids: readonly string[], body: string): readonly string[] {
  return ids.filter((id) => !body.includes(`"${id}"`));
}

export function proxyFingerprint(proxies: readonly ConstraintUnitProxy[]): string {
  return proxies
    .map((proxy) => `${proxy.kind} ${proxy.unit.elexonId} ${proxy.gspGroupId} ${proxy.submitted}`)
    .join("\n");
}

function rowsForDay(payloads: readonly unknown[], day: SettlementDate): Row[] {
  const rows: Row[] = [];
  for (const payload of payloads) {
    for (const row of dataRows(payload)) {
      if (onDay(row, day)) rows.push(row);
    }
  }
  return rows;
}

function firstPerUnit(rows: readonly Row[], reference: ParsedReference): Row[] {
  const seen = new Set<string>();
  const kept: Row[] = [];
  for (const row of rows) {
    const id = resolveElexon(row, reference);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    kept.push(row);
  }
  return kept;
}

function scottishIds(rows: readonly Row[], reference: ParsedReference): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    const id = resolveElexon(row, reference);
    if (id === null) continue;
    const unit = reference.byElexon.get(id);
    if (unit !== undefined && scottishGsp(unit.gspGroupId) !== null) ids.add(id);
  }
  return ids;
}

function reduceBoalf(rows: readonly Row[], reference: ParsedReference, scottish: ReadonlySet<string>): Row[] {
  const firstTrue = new Map<string, Row>();
  const firstFalse = new Map<string, Row>();
  for (const row of rows) {
    const id = resolveElexon(row, reference);
    if (id === null) continue;
    const bucket = isSoFlag(row.soFlag) ? firstTrue : firstFalse;
    if (!bucket.has(id)) bucket.set(id, row);
  }
  const kept: Row[] = [...firstTrue.values()];
  for (const [id, row] of firstFalse) {
    if (!firstTrue.has(id) && scottish.has(id)) kept.push(row);
  }
  return kept;
}

export function reduceProxyBodies(input: {
  readonly day: SettlementDate;
  readonly reference: unknown;
  readonly mdo: readonly unknown[];
  readonly mdb: readonly unknown[];
  readonly boalf: unknown;
}): {
  readonly reference: readonly Row[];
  readonly mdo: { readonly data: readonly Row[] };
  readonly mdb: { readonly data: readonly Row[] };
  readonly boalf: { readonly data: readonly Row[] };
} {
  const reference = parseReference(input.reference);
  const mdoRows = firstPerUnit(rowsForDay(input.mdo, input.day), reference);
  const mdbRows = firstPerUnit(rowsForDay(input.mdb, input.day), reference);
  const scottish = scottishIds([...mdoRows, ...mdbRows], reference);
  const boalfRows = reduceBoalf(rowsForDay([input.boalf], input.day), reference, scottish);
  const keep = new Set<string>();
  for (const row of [...mdoRows, ...mdbRows, ...boalfRows]) {
    const id = resolveElexon(row, reference);
    if (id !== null) keep.add(id);
  }
  const keptReference: Row[] = [];
  const seen = new Set<string>();
  for (const row of referenceRows(input.reference)) {
    const elexon = optionalText(row.elexonBmUnit);
    if (elexon === null || !keep.has(elexon) || seen.has(elexon)) continue;
    seen.add(elexon);
    keptReference.push(row);
  }
  return {
    reference: keptReference,
    mdo: { data: mdoRows },
    mdb: { data: mdbRows },
    boalf: { data: boalfRows },
  };
}
