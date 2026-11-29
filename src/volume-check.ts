import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { periodIndex, settlementDate, settlementPeriod } from "./domain.ts";
import { parseVolumeFixture, type FixtureUnit, type VolumeFixture } from "./fixture.ts";
import { acceptanceBidEnergy, settlementMidnightMs, settleBidVolume } from "./volume.ts";

const BASE = "https://data.elexon.co.uk/bmrs/api/v1";
const UNITS = ["2__PFLEX002", "E_ARBRB-1", "V__PHABI010"] as const;
const FIXTURE_PATH = fileURLToPath(new URL("../fixtures/2026-11-18.json", import.meta.url));
const TOLERANCE_MWH = 0.0001;

type Row = Record<string, unknown>;

type Segment = {
  readonly start: number;
  readonly end: number;
  readonly left: number;
  readonly right: number;
  readonly startAt: string;
  readonly endAt: string;
};

type PlainPoint = { readonly at: string; readonly mw: number };

type PlainUnit = {
  readonly elexonId: string;
  readonly nationalGridId: string;
  readonly gspGroupId: "_N" | "_P";
  readonly fuelType: string | null;
  readonly name: string;
  readonly publicPn: { readonly points: readonly PlainPoint[] };
  readonly acceptances: readonly {
    readonly id: number;
    readonly acceptedAt: string;
    readonly so: boolean;
    readonly stor: boolean;
    readonly rr: boolean;
    readonly deemed: boolean;
    readonly amended: boolean;
    readonly profile: readonly PlainPoint[];
  }[];
  readonly published: readonly {
    readonly acceptanceId: number;
    readonly settlementPeriod: number;
    readonly volumeMwh: number;
  }[];
  readonly profileGaps: number;
  readonly profileOverlaps: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function getJson(url: string): Promise<unknown> {
  let delay = 1000;
  let last = "no response";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "bess-constraint-replay" },
      });
      if (!res.ok) {
        last = `${res.status} ${(await res.text()).slice(0, 300)}`;
        if ([429, 500, 502, 503].includes(res.status) && attempt < 3) {
          await sleep(delay);
          delay *= 2;
          continue;
        }
        throw new Error(`GET ${url}\n${last}`);
      }
      return await res.json();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("GET ")) throw err;
      last = String(err);
      if (attempt < 3) {
        await sleep(delay);
        delay *= 2;
        continue;
      }
      throw new Error(`GET ${url}\n${last}`);
    }
  }
  throw new Error(`GET ${url}\n${last}`);
}

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rowsOf(payload: unknown): Row[] {
  const list = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.data) ? payload.data : [];
  return list.filter(isRecord);
}

function midnight(date: string): number {
  return settlementMidnightMs(settlementDate(date));
}

function isoZ(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function dayLengthOk(date: string): boolean {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return midnight(next) - midnight(date) === 86_400_000;
}

function num(row: Row, key: string): number {
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) return Number(value);
  throw new Error(`bad ${key}`);
}

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`bad ${key}`);
  return value;
}

function isFlag(value: unknown): boolean {
  return value === true || value === "true";
}

function dedupe(rows: readonly Row[], keys: readonly string[]): Row[] {
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const row of rows) {
    const marker = keys.map((key) => String(row[key])).join("|");
    if (seen.has(marker)) continue;
    seen.add(marker);
    out.push(row);
  }
  return out;
}

function segmentsFromRows(rows: readonly Row[]): Segment[] {
  const segs: Segment[] = [];
  for (const row of rows) {
    const startAt = text(row, "timeFrom");
    const endAt = text(row, "timeTo");
    const start = Date.parse(startAt);
    const end = Date.parse(endAt);
    if (end <= start) continue;
    segs.push({
      start,
      end,
      left: num(row, "levelFrom"),
      right: num(row, "levelTo"),
      startAt,
      endAt,
    });
  }
  segs.sort((a, b) => a.start - b.start || a.end - b.end);
  return segs;
}

function profileFromSegments(segs: readonly Segment[]): {
  points: PlainPoint[];
  gaps: number;
  overlaps: number;
} {
  const points: PlainPoint[] = [];
  let gaps = 0;
  let overlaps = 0;
  let lastMs = Number.NaN;
  let lastMw = Number.NaN;
  for (const seg of segs) {
    if (points.length === 0) {
      points.push({ at: seg.startAt, mw: seg.left }, { at: seg.endAt, mw: seg.right });
    } else if (lastMs === seg.start && lastMw === seg.left) {
      points.push({ at: seg.endAt, mw: seg.right });
    } else if (lastMs === seg.start) {
      points.push({ at: seg.startAt, mw: seg.left }, { at: seg.endAt, mw: seg.right });
    } else if (lastMs < seg.start) {
      gaps += 1;
      points.push({ at: seg.startAt, mw: seg.left }, { at: seg.endAt, mw: seg.right });
    } else {
      overlaps += 1;
      points.push({ at: seg.startAt, mw: seg.left }, { at: seg.endAt, mw: seg.right });
    }
    lastMs = seg.end;
    lastMw = seg.right;
  }
  return { points, gaps, overlaps };
}

function chosenRows(group: readonly Row[]): { rows: Row[]; amended: boolean } {
  const amended = group.filter((row) => {
    const flag = row.amendmentFlag;
    return flag !== undefined && flag !== null && flag !== "ORI";
  });
  if (amended.length > 0) return { rows: amended, amended: true };
  return { rows: [...group], amended: false };
}

async function fetchWindow(kind: "boalf" | "pn", bmUnit: string, start: number, end: number): Promise<Row[]> {
  const params = new URLSearchParams({ from: isoZ(start), to: isoZ(end), bmUnit });
  const url =
    kind === "boalf"
      ? `${BASE}/datasets/BOALF?${params}`
      : `${BASE}/balancing/physical?${params}&dataset=PN`;
  return rowsOf(await getJson(url));
}

type ReferenceUnit = {
  readonly nationalGridId: string;
  readonly gspGroupId: "_N" | "_P";
  readonly fuelType: string | null;
  readonly name: string;
};

async function loadReference(ids: readonly string[]): Promise<Map<string, ReferenceUnit>> {
  const rows = rowsOf(await getJson(`${BASE}/reference/bmunits/all`));
  const wanted = new Set(ids);
  const found = new Map<string, ReferenceUnit>();
  for (const row of rows) {
    const elexon = row.elexonBmUnit;
    if (typeof elexon !== "string" || !wanted.has(elexon) || found.has(elexon)) continue;
    const gsp = row.gspGroupId;
    if (gsp !== "_N" && gsp !== "_P") throw new Error(`${elexon} is not in GSP _N or _P`);
    const fuel = row.fuelType;
    found.set(elexon, {
      nationalGridId: text(row, "nationalGridBmUnit"),
      gspGroupId: gsp,
      fuelType: fuel == null ? null : text(row, "fuelType"),
      name: typeof row.bmUnitName === "string" && row.bmUnitName.length > 0 ? row.bmUnitName : elexon,
    });
  }
  return found;
}

async function loadUnit(date: string, elexonId: string, reference: ReferenceUnit): Promise<PlainUnit> {
  const startOfDay = midnight(date);
  const windows: Array<[number, number]> = [
    [startOfDay - 12 * 3_600_000, startOfDay],
    [startOfDay, startOfDay + 24 * 3_600_000],
    [startOfDay + 24 * 3_600_000, startOfDay + 36 * 3_600_000],
  ];
  let boRows: Row[] = [];
  let pnRows: Row[] = [];
  for (const [start, end] of windows) {
    boRows = boRows.concat(await fetchWindow("boalf", elexonId, start, end));
    pnRows = pnRows.concat(await fetchWindow("pn", elexonId, start, end));
  }
  boRows = dedupe(
    boRows.filter((row) => row.dataset === "BOALF"),
    ["acceptanceNumber", "timeFrom", "timeTo", "levelFrom", "levelTo", "amendmentFlag"],
  );
  pnRows = dedupe(
    pnRows.filter((row) => row.dataset === "PN"),
    ["timeFrom", "timeTo", "levelFrom", "levelTo", "settlementPeriod", "settlementDate"],
  );
  const grouped = new Map<number, Row[]>();
  for (const row of boRows) {
    const id = num(row, "acceptanceNumber");
    const list = grouped.get(id) ?? [];
    list.push(row);
    grouped.set(id, list);
  }
  let profileGaps = 0;
  let profileOverlaps = 0;
  const acceptances = [];
  for (const [id, group] of grouped) {
    const chosen = chosenRows(group);
    const segs = segmentsFromRows(chosen.rows);
    if (segs.length === 0) continue;
    const profile = profileFromSegments(segs);
    profileGaps += profile.gaps;
    profileOverlaps += profile.overlaps;
    const head = chosen.rows[0];
    if (head === undefined) continue;
    acceptances.push({
      id,
      acceptedAt: text(head, "acceptanceTime"),
      so: isFlag(head.soFlag),
      stor: isFlag(head.storFlag),
      rr: isFlag(head.rrFlag),
      deemed: isFlag(head.deemedBoFlag),
      amended: chosen.amended,
      profile: profile.points,
    });
  }
  acceptances.sort((a, b) => Date.parse(a.acceptedAt) - Date.parse(b.acceptedAt) || a.id - b.id);
  const pnProfile = profileFromSegments(segmentsFromRows(pnRows));
  profileGaps += pnProfile.gaps;
  profileOverlaps += pnProfile.overlaps;
  const boav = rowsOf(
    await getJson(`${BASE}/balancing/settlement/acceptance/volumes/all/bid/${date}?bmUnit=${encodeURIComponent(elexonId)}`),
  );
  const published = boav
    .map((row) => ({
      acceptanceId: num(row, "acceptanceId"),
      settlementPeriod: num(row, "settlementPeriod"),
      volumeMwh: num(row, "totalVolumeAccepted"),
    }))
    .sort((a, b) => a.settlementPeriod - b.settlementPeriod || a.acceptanceId - b.acceptanceId);
  return {
    elexonId,
    nationalGridId: reference.nationalGridId,
    gspGroupId: reference.gspGroupId,
    fuelType: reference.fuelType,
    name: reference.name,
    publicPn: { points: pnProfile.points },
    acceptances,
    published,
    profileGaps,
    profileOverlaps,
  };
}

type UnitResult = {
  readonly elexonId: string;
  readonly rows: number;
  readonly matched: number;
  readonly missing: number;
  readonly worst: number;
  readonly mixed: number;
  readonly mixedExample: string;
};

function compareUnit(unit: FixtureUnit, fixture: VolumeFixture): UnitResult {
  const byPeriod = new Map<number, FixtureUnit["published"][number][]>();
  for (const row of unit.published) {
    const list = byPeriod.get(row.settlementPeriod) ?? [];
    list.push(row);
    byPeriod.set(row.settlementPeriod, list);
  }
  let matched = 0;
  let missing = 0;
  let worst = 0;
  let mixed = 0;
  let mixedExample = "";
  for (const [index, rows] of byPeriod) {
    const period = settlementPeriod(fixture.day, periodIndex(index));
    const input = { acceptances: unit.acceptances, publicPn: unit.publicPn, period };
    const computed = new Map(settleBidVolume(input).map((row) => [Number(row.acceptanceId), row.volumeMwh]));
    const energy = new Map(acceptanceBidEnergy(input).map((row) => [Number(row.acceptanceId), row]));
    for (const row of rows) {
      const volume = computed.get(row.acceptanceId);
      if (volume === undefined) {
        missing += 1;
        continue;
      }
      worst = Math.max(worst, Math.abs(volume - row.volumeMwh));
      matched += 1;
      const both = energy.get(row.acceptanceId);
      if (both !== undefined && Math.abs(both.netMwh - both.bidMwh) > 1e-9) {
        mixed += 1;
        if (mixedExample.length === 0) {
          mixedExample = `${unit.elexonId} sp ${index} acceptance ${row.acceptanceId}`;
        }
      }
    }
  }
  return {
    elexonId: unit.elexonId,
    rows: unit.published.length,
    matched,
    missing,
    worst,
    mixed,
    mixedExample,
  };
}

function fixturePassMs(fixture: VolumeFixture): number {
  const started = performance.now();
  for (const unit of fixture.units) {
    const periods = new Set(unit.published.map((row) => row.settlementPeriod));
    for (const index of periods) {
      settleBidVolume({
        acceptances: unit.acceptances,
        publicPn: unit.publicPn,
        period: settlementPeriod(fixture.day, periodIndex(index)),
      });
    }
  }
  return performance.now() - started;
}

function fmtWorst(value: number): string {
  if (value === 0) return "0";
  return value.toExponential(3);
}

function printResults(
  results: readonly UnitResult[],
  profileGaps: number | null,
  profileOverlaps: number | null,
  elapsedMs: number,
): boolean {
  let rows = 0;
  let matched = 0;
  let missing = 0;
  let worst = 0;
  let mixed = 0;
  let mixedExample = "";
  for (const result of results) {
    rows += result.rows;
    matched += result.matched;
    missing += result.missing;
    worst = Math.max(worst, result.worst);
    mixed += result.mixed;
    if (mixedExample.length === 0) mixedExample = result.mixedExample;
    console.log(`unit ${result.elexonId}`);
    console.log(`boav_bid_rows ${result.rows}`);
    console.log(`matched ${result.matched}`);
    console.log(`missing_profile ${result.missing}`);
    console.log(`worst_abs_mwh ${fmtWorst(result.worst)}`);
  }
  console.log(`boav_bid_rows_total ${rows}`);
  console.log(`matched_total ${matched}`);
  console.log(`missing_profile ${missing}`);
  console.log(`worst_abs_mwh ${fmtWorst(worst)}`);
  console.log(`profile_gaps ${profileGaps === null ? "not_fetched" : profileGaps}`);
  console.log(`profile_overlaps ${profileOverlaps === null ? "not_fetched" : profileOverlaps}`);
  console.log(`mixed_sign_rows ${mixed}`);
  if (mixedExample.length > 0) console.log(`mixed_sign_example ${mixedExample}`);
  console.log(`fixture_pass_ms ${elapsedMs.toFixed(3)}`);
  const gapsOk =
    (profileGaps === null || profileGaps === 0) && (profileOverlaps === null || profileOverlaps === 0);
  const pass = missing === 0 && worst < TOLERANCE_MWH && elapsedMs < 100 && gapsOk;
  console.log(pass ? "result pass" : "result fail");
  return pass;
}

function plainFixture(date: string, units: readonly PlainUnit[]): unknown {
  return {
    settlementDate: date,
    periodsInDay: 48,
    units: units.map((unit) => ({
      elexonId: unit.elexonId,
      nationalGridId: unit.nationalGridId,
      gspGroupId: unit.gspGroupId,
      fuelType: unit.fuelType,
      name: unit.name,
      publicPn: unit.publicPn,
      acceptances: unit.acceptances,
      published: unit.published,
    })),
  };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const writeFixture = args.includes("--write-fixture");
  const date = args.find((arg) => /^\d{4}-\d{2}-\d{2}$/.test(arg)) ?? "2026-11-18";
  if (!dayLengthOk(date)) {
    console.error(`${date} is a clock-change settlement day. This check refuses 46-period and 50-period days.`);
    return 1;
  }
  console.log(`settlement_date ${date}`);
  console.log(`units ${UNITS.join(" ")}`);

  let profileGaps = 0;
  let profileOverlaps = 0;
  let liveFixture: VolumeFixture | null = null;
  let pendingWrite: unknown = null;
  if (live || writeFixture) {
    const reference = await loadReference(UNITS);
    const loaded: PlainUnit[] = [];
    for (const id of UNITS) {
      const meta = reference.get(id);
      if (meta === undefined) throw new Error(`reference has no ${id}`);
      const unit = await loadUnit(date, id, meta);
      profileGaps += unit.profileGaps;
      profileOverlaps += unit.profileOverlaps;
      loaded.push(unit);
    }
    const plain = plainFixture(date, loaded);
    liveFixture = parseVolumeFixture(plain);
    if (writeFixture && date !== "2026-11-18") {
      throw new Error("the committed fixture is only written for 2026-11-18");
    }
    pendingWrite = writeFixture ? plain : null;
  }

  const stored = existsSync(FIXTURE_PATH)
    ? parseVolumeFixture(JSON.parse(readFileSync(FIXTURE_PATH, "utf8")))
    : null;
  const timed = stored ?? liveFixture;
  if (timed === null) throw new Error(`missing ${FIXTURE_PATH}`);
  const elapsed = fixturePassMs(timed);
  const compared = liveFixture ?? timed;
  const results = compared.units.map((unit) => compareUnit(unit, compared));
  const counted = live || writeFixture;
  const pass = printResults(results, counted ? profileGaps : null, counted ? profileOverlaps : null, elapsed);
  if (pass && pendingWrite !== null) {
    mkdirSync(dirname(FIXTURE_PATH), { recursive: true });
    writeFileSync(FIXTURE_PATH, `${JSON.stringify(pendingWrite, null, 2)}\n`);
    console.log(`wrote ${FIXTURE_PATH}`);
  }
  return pass ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && fileURLToPath(import.meta.url) === realpathSync(resolve(entry))) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.stack ?? err.message : String(err));
      process.exit(1);
    },
  );
}
