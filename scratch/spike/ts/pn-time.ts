const BASE = "https://data.elexon.co.uk/bmrs/api/v1";
const ARCHIVE = "https://archive.data.elexon.co.uk/iris-archive";
const NESO = "https://api.neso.energy/api/3/action";
const NESO_PN = "dfe1d229-e973-43c6-b5eb-c28ad59d7136";
const UNITS = ["2__PFLEX002", "E_ARBRB-1", "V__PHABI010"] as const;
const DATES = ["2026-11-16", "2026-11-18", "2026-11-22"] as const;
const THREE_H = 3 * 3_600_000;
const USER_AGENT = "bess-constraint-replay-spike";

type UnitId = (typeof UNITS)[number];

type PnPoint = {
  readonly blobName: string;
  readonly uploadTime: string;
  readonly fileStamp: string;
  readonly unit: UnitId;
  readonly ng: string;
  readonly settlementDate: string;
  readonly settlementPeriod: number;
  readonly timeFrom: string;
  readonly timeTo: string;
  readonly levelFrom: number;
  readonly levelTo: number;
};

type Segment = {
  readonly timeFrom: string;
  readonly timeTo: string;
  readonly levelFrom: number;
  readonly levelTo: number;
};

type SoAcceptance = {
  readonly unit: UnitId;
  readonly id: number;
  readonly acceptedAt: string;
  readonly segments: readonly Segment[];
};

type Notice = {
  readonly dataset: "MELS" | "MILS";
  readonly unit: UnitId;
  readonly notificationTime: string;
  readonly notificationSequence: number;
  readonly timeFrom: string;
  readonly timeTo: string;
  readonly levelFrom: number;
  readonly levelTo: number;
};

type LoopClass =
  | {
      readonly kind: "confirmed_loop";
      readonly publishTime: string;
      readonly earlierLevel: number;
      readonly laterLevel: number;
      readonly furtherAcceptanceId: number;
    }
  | { readonly kind: "not_a_loop"; readonly publishTime: string }
  | {
      readonly kind: "still_untimeable";
      readonly blobsInWindow: number;
      readonly periodsInWindow: number;
      readonly periodsWithTwoBlobs: number;
    };

type ListedBlob = { readonly name: string; readonly uploadTime: string };

let requests = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNumber(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function rowsOf(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord);
  }
  if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
  return payload.data.filter(isRecord);
}

function isUnit(value: string): value is UnitId {
  return UNITS.some((unit) => unit === value);
}

async function getText(url: string): Promise<{ status: number; body: string }> {
  let delay = 1000;
  let last = "no response";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    requests += 1;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json, application/xml, text/xml", "User-Agent": USER_AGENT },
      });
      const body = await res.text();
      if (!res.ok) {
        last = `${res.status} ${body.slice(0, 240)}`;
        if ([429, 500, 502, 503].includes(res.status) && attempt < 3) {
          await sleep(delay);
          delay *= 2;
          continue;
        }
        throw new Error(`GET ${url}\n${last}`);
      }
      return { status: res.status, body };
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

async function getJson(url: string): Promise<unknown> {
  const { body } = await getText(url);
  return JSON.parse(body);
}

async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index]);
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

function fileStamp(name: string): string | null {
  const match = name.match(/_(\d{12})_/);
  if (!match) return null;
  const raw = match[1];
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:00Z`;
}

function listBlobs(xml: string): { blobs: ListedBlob[]; marker: string } {
  const blobs: ListedBlob[] = [];
  for (const part of xml.split("<Blob>").slice(1)) {
    const name = part.match(/<Name>([^<]+)<\/Name>/)?.[1];
    const uploadTime = part.match(/<Key>UploadTime<\/Key><Value>([^<]+)<\/Value>/)?.[1];
    if (name && uploadTime) blobs.push({ name, uploadTime });
  }
  const marker = xml.match(/<NextMarker>([^<]*)<\/NextMarker>/)?.[1]?.trim() ?? "";
  return { blobs, marker };
}

async function listDataset(dataset: string, from: string, to: string): Promise<ListedBlob[]> {
  const where = `"Dataset" = '${dataset}' AND "UploadTime" >= '${from}' AND "UploadTime" < '${to}'`;
  const found: ListedBlob[] = [];
  let marker = "";
  do {
    const params = `comp=blobs&restype=container&maxresults=5000&where=${encodeURIComponent(where)}`;
    const page = marker ? `${params}&marker=${encodeURIComponent(marker)}` : params;
    const { body } = await getText(`${ARCHIVE}?${page}`);
    const parsed = listBlobs(body.replace(/^\uFEFF/, ""));
    found.push(...parsed.blobs);
    marker = parsed.marker;
  } while (marker);
  return found;
}

function parsePn(blobName: string, uploadTime: string, payload: unknown): {
  points: PnPoint[];
  keys: string[];
  periods: number;
} {
  const stamp = fileStamp(blobName) ?? "";
  const keys = new Set<string>();
  const periods = new Set<number>();
  const points: PnPoint[] = [];
  for (const row of rowsOf(payload)) {
    for (const key of Object.keys(row)) keys.add(key);
    const unit = readString(row, "bmUnit");
    const settlementDate = readString(row, "settlementDate");
    const settlementPeriod = readNumber(row, "settlementPeriod");
    const timeFrom = readString(row, "timeFrom");
    const timeTo = readString(row, "timeTo");
    const levelFrom = readNumber(row, "levelFrom");
    const levelTo = readNumber(row, "levelTo");
    const ng = readString(row, "nationalGridBmUnit");
    if (
      !unit ||
      !isUnit(unit) ||
      !settlementDate ||
      settlementPeriod === null ||
      !timeFrom ||
      !timeTo ||
      levelFrom === null ||
      levelTo === null ||
      !ng
    ) {
      if (settlementPeriod !== null) periods.add(settlementPeriod);
      continue;
    }
    periods.add(settlementPeriod);
    points.push({
      blobName,
      uploadTime,
      fileStamp: stamp,
      unit,
      ng,
      settlementDate,
      settlementPeriod,
      timeFrom,
      timeTo,
      levelFrom,
      levelTo,
    });
  }
  return { points, keys: [...keys].sort(), periods: periods.size };
}

function parseAcceptances(unit: UnitId, payload: unknown): SoAcceptance[] {
  const grouped = new Map<number, { acceptedAt: string; segments: Segment[] }>();
  for (const row of rowsOf(payload)) {
    if (row.soFlag !== true) continue;
    const id = readNumber(row, "acceptanceNumber");
    const acceptedAt = readString(row, "acceptanceTime");
    const timeFrom = readString(row, "timeFrom");
    const timeTo = readString(row, "timeTo");
    const levelFrom = readNumber(row, "levelFrom");
    const levelTo = readNumber(row, "levelTo");
    if (id === null || !acceptedAt || !timeFrom || !timeTo || levelFrom === null || levelTo === null) {
      continue;
    }
    const current = grouped.get(id) ?? { acceptedAt, segments: [] };
    current.segments.push({ timeFrom, timeTo, levelFrom, levelTo });
    grouped.set(id, current);
  }
  return [...grouped.entries()].map(([id, value]) => ({
    unit,
    id,
    acceptedAt: value.acceptedAt,
    segments: value.segments.sort((a, b) => a.timeFrom.localeCompare(b.timeFrom)),
  }));
}

function covers(point: PnPoint, at: string): boolean {
  return point.timeFrom <= at && at < point.timeTo;
}

function belowPn(acceptance: SoAcceptance, points: readonly PnPoint[]): boolean {
  return acceptance.segments.some((segment) => {
    const cover = points.find(
      (point) => point.unit === acceptance.unit && covers(point, segment.timeFrom),
    );
    if (!cover) return false;
    return segment.levelFrom < cover.levelFrom || segment.levelTo < cover.levelTo;
  });
}

function periodKey(point: PnPoint): string {
  return `${point.settlementDate}|${point.settlementPeriod}`;
}

function classify(input: {
  readonly acceptance: SoAcceptance;
  readonly points: readonly PnPoint[];
  readonly laterBidIds: readonly { readonly id: number; readonly atMs: number }[];
}): { readonly loop: LoopClass; readonly inWindow: PnPoint[] } {
  const start = Date.parse(input.acceptance.acceptedAt);
  const end = start + THREE_H;
  const mine = input.points.filter((point) => point.unit === input.acceptance.unit);
  const inWindow = mine.filter((point) => {
    const uploaded = Date.parse(point.uploadTime);
    return uploaded > start && uploaded <= end;
  });
  const periods = new Set(inWindow.map(periodKey));
  let periodsWithTwoBlobs = 0;
  const revisions: { earlier: PnPoint; later: PnPoint }[] = [];
  for (const period of periods) {
    const versions = mine.filter((point) => periodKey(point) === period);
    const blobs = new Map<string, PnPoint>();
    for (const point of versions) {
      const kept = blobs.get(point.blobName);
      if (!kept || point.timeFrom < kept.timeFrom) blobs.set(point.blobName, point);
    }
    const ordered = [...blobs.values()].sort(
      (a, b) => Date.parse(a.uploadTime) - Date.parse(b.uploadTime),
    );
    if (ordered.length < 2) continue;
    periodsWithTwoBlobs += 1;
    for (let index = 1; index < ordered.length; index += 1) {
      const later = ordered[index];
      const earlier = ordered[index - 1];
      const uploaded = Date.parse(later.uploadTime);
      if (uploaded > start && uploaded <= end) revisions.push({ earlier, later });
    }
  }
  const blobNames = new Set(inWindow.map((point) => point.blobName));
  if (revisions.length === 0) {
    return {
      loop: {
        kind: "still_untimeable",
        blobsInWindow: blobNames.size,
        periodsInWindow: periods.size,
        periodsWithTwoBlobs,
      },
      inWindow,
    };
  }
  const rise = revisions.find(
    (pair) => pair.later.levelFrom > pair.earlier.levelFrom || pair.later.levelTo > pair.earlier.levelTo,
  );
  if (!rise) {
    return { loop: { kind: "not_a_loop", publishTime: revisions[0].later.uploadTime }, inWindow };
  }
  const publishMs = Date.parse(rise.later.uploadTime);
  const further = input.laterBidIds.find((bid) => bid.atMs > publishMs);
  if (!further) {
    return { loop: { kind: "not_a_loop", publishTime: rise.later.uploadTime }, inWindow };
  }
  return {
    loop: {
      kind: "confirmed_loop",
      publishTime: rise.later.uploadTime,
      earlierLevel: rise.earlier.levelFrom,
      laterLevel: rise.later.levelFrom,
      furtherAcceptanceId: further.id,
    },
    inWindow,
  };
}

function parseNotices(dataset: "MELS" | "MILS", unit: UnitId, payload: unknown): {
  notices: Notice[];
  keys: string[];
} {
  const keys = new Set<string>();
  const notices: Notice[] = [];
  for (const row of rowsOf(payload)) {
    for (const key of Object.keys(row)) keys.add(key);
    const notificationTime = readString(row, "notificationTime");
    const notificationSequence = readNumber(row, "notificationSequence");
    const timeFrom = readString(row, "timeFrom");
    const timeTo = readString(row, "timeTo");
    const levelFrom = readNumber(row, "levelFrom");
    const levelTo = readNumber(row, "levelTo");
    if (
      !notificationTime ||
      notificationSequence === null ||
      !timeFrom ||
      !timeTo ||
      levelFrom === null ||
      levelTo === null
    ) {
      continue;
    }
    notices.push({
      dataset,
      unit,
      notificationTime,
      notificationSequence,
      timeFrom,
      timeTo,
      levelFrom,
      levelTo,
    });
  }
  return { notices, keys: [...keys].sort() };
}

function dedupeNotices(notices: readonly Notice[]): Notice[] {
  const seen = new Set<string>();
  const out: Notice[] = [];
  for (const notice of notices) {
    const key = [
      notice.dataset,
      notice.unit,
      notice.notificationSequence,
      notice.timeFrom,
      notice.timeTo,
      notice.levelFrom,
      notice.levelTo,
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(notice);
  }
  return out;
}

function threeHourChunks(date: string): { from: string; to: string }[] {
  const start = Date.parse(`${date}T00:00:00Z`);
  const chunks: { from: string; to: string }[] = [];
  for (let step = 0; step < 9; step += 1) {
    const from = new Date(start + step * THREE_H).toISOString().replace(/\.\d{3}Z$/, "Z");
    const to = new Date(start + (step + 1) * THREE_H).toISOString().replace(/\.\d{3}Z$/, "Z");
    chunks.push({ from, to });
  }
  return chunks;
}

function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

async function loadNotices(dataset: "MELS" | "MILS"): Promise<{ notices: Notice[]; keys: string[] }> {
  const jobs: { unit: UnitId; from: string; to: string }[] = [];
  for (const unit of UNITS) {
    for (const date of DATES) {
      for (const chunk of threeHourChunks(date)) jobs.push({ unit, ...chunk });
    }
  }
  const pages = await mapPool(jobs, 4, async (job) => {
    const url =
      `${BASE}/datasets/${dataset}/stream?from=${job.from}&to=${job.to}` +
      `&bmUnit=${encodeURIComponent(job.unit)}`;
    return parseNotices(dataset, job.unit, await getJson(url));
  });
  const keys = new Set<string>();
  const notices: Notice[] = [];
  for (const page of pages) {
    for (const key of page.keys) keys.add(key);
    notices.push(...page.notices);
  }
  return { notices: dedupeNotices(notices), keys: [...keys].sort() };
}

async function oneDatasetKeys(dataset: string, from: string, to: string): Promise<string[]> {
  const blobs = await listDataset(dataset, from, to);
  const first = blobs[0];
  if (!first) return [];
  const payload = await getJson(`${ARCHIVE}/${first.name}`);
  const keys = new Set<string>();
  for (const row of rowsOf(payload)) {
    for (const key of Object.keys(row)) keys.add(key);
  }
  return [...keys].sort();
}

function noticesAfter(acceptance: SoAcceptance, notices: readonly Notice[]): Notice[] {
  const start = Date.parse(acceptance.acceptedAt);
  const end = start + THREE_H;
  return notices.filter((notice) => {
    if (notice.unit !== acceptance.unit) return false;
    const at = Date.parse(notice.notificationTime);
    return at > start && at <= end;
  });
}

function lineForClass(loop: LoopClass): string {
  if (loop.kind === "confirmed_loop") {
    return `class confirmed_loop publish ${loop.publishTime} level ${loop.earlierLevel} to ${loop.laterLevel} further_acceptance ${loop.furtherAcceptanceId}`;
  }
  if (loop.kind === "not_a_loop") {
    return `class not_a_loop publish ${loop.publishTime}`;
  }
  return `class still_untimeable blobs_in_3h ${loop.blobsInWindow} periods_in_3h ${loop.periodsInWindow} periods_with_two_blobs ${loop.periodsWithTwoBlobs}`;
}

async function main(): Promise<void> {
  const started = Date.now();
  const lines: string[] = [];
  const say = (line: string): void => {
    lines.push(line);
    console.log(line);
  };

  say("spike pn-time");
  say("language typescript");
  say("throwaway yes");
  say("command node --experimental-strip-types scratch/spike/ts/pn-time.ts");
  say(`dates ${DATES.join(" ")}`);
  say(`units ${UNITS.join(" ")}`);
  say(`started_utc ${new Date().toISOString()}`);
  say("question order a PN change publish time against a soFlag bid acceptance time");
  say("pass_rule at least one soFlag bid-down whose class is confirmed_loop or not_a_loop");
  say("fail_rule every soFlag bid-down is still_untimeable, or there is no bid-down");
  say("class_rule confirmed_loop and not_a_loop require two PN blobs for one settlement period");
  say("upload_time_rule a single blob UploadTime is the batch publish of that period, not a revision");

  const windows = DATES.map((date) => ({
    from: `${date}T00:00:00Z`,
    to: `${shiftDate(date, 1)}T04:00:00Z`,
  }));
  const listed: ListedBlob[] = [];
  for (const window of windows) {
    const page = await listDataset("PN", window.from, window.to);
    say(`iris_pn_list ${window.from} ${window.to} blobs ${page.length} http 200`);
    listed.push(...page);
  }
  const uniqueBlobs = new Map<string, ListedBlob>();
  for (const blob of listed) uniqueBlobs.set(blob.name, blob);

  const slots = new Map<string, number>();
  const deltas: number[] = [];
  for (const blob of uniqueBlobs.values()) {
    const stamp = fileStamp(blob.name);
    if (!stamp) continue;
    slots.set(stamp, (slots.get(stamp) ?? 0) + 1);
    deltas.push((Date.parse(blob.uploadTime) - Date.parse(stamp)) / 1000);
  }
  const duplicateSlots = [...slots.values()].filter((count) => count > 1).length;
  deltas.sort((a, b) => a - b);
  say(`pn_blobs ${uniqueBlobs.size}`);
  say(`pn_filename_slots ${slots.size}`);
  say(`pn_filename_slots_with_two_files ${duplicateSlots}`);
  if (deltas.length) {
    say(
      `upload_minus_filename_s min ${deltas[0]} max ${deltas[deltas.length - 1]} n ${deltas.length}`,
    );
  }

  const downloaded = await mapPool([...uniqueBlobs.values()], 8, async (blob) => {
    const payload = await getJson(`${ARCHIVE}/${blob.name}`);
    return parsePn(blob.name, blob.uploadTime, payload);
  });
  const points: PnPoint[] = [];
  const keySet = new Set<string>();
  let multiPeriodFiles = 0;
  for (const file of downloaded) {
    points.push(...file.points);
    for (const key of file.keys) keySet.add(key);
    if (file.periods > 1) multiPeriodFiles += 1;
  }
  say(`pn_row_keys ${[...keySet].sort().join(" ")}`);
  say(`pn_files_covering_two_periods ${multiPeriodFiles}`);
  say(`pn_rows_for_units ${points.length}`);
  console.error(`progress pn rows ${points.length} requests ${requests}`);
  const submissionKeys = [...keySet].filter((key) =>
    /notification|submission|publish|created|received/i.test(key),
  );
  say(`pn_submission_like_keys ${submissionKeys.length ? submissionKeys.join(" ") : "none"}`);

  const qpnKeys = await oneDatasetKeys("QPN", "2026-11-18T12:00:00Z", "2026-11-18T13:00:00Z");
  const bodKeys = await oneDatasetKeys("BOD", "2026-11-18T12:00:00Z", "2026-11-18T13:00:00Z");
  say(`qpn_row_keys ${qpnKeys.join(" ") || "none"}`);
  say(`bod_row_keys ${bodKeys.join(" ") || "none"}`);

  const acceptances: SoAcceptance[] = [];
  for (const date of DATES) {
    for (const unit of UNITS) {
      const url =
        `${BASE}/datasets/BOALF?from=${date}T00:00:00Z&to=${shiftDate(date, 1)}T00:00:00Z` +
        `&bmUnit=${encodeURIComponent(unit)}`;
      const parsed = parseAcceptances(unit, await getJson(url));
      say(`boalf ${date} ${unit} so_acceptances ${parsed.length}`);
      for (const acceptance of parsed) {
        const key = `${acceptance.unit}|${acceptance.id}`;
        if (acceptances.some((kept) => `${kept.unit}|${kept.id}` === key)) continue;
        acceptances.push(acceptance);
      }
    }
  }

  const bids = acceptances.filter((acceptance) => belowPn(acceptance, points));
  const notBelow = acceptances.length - bids.length;
  say(`so_acceptances ${acceptances.length}`);
  say(`so_acceptances_below_published_pn ${bids.length}`);
  say(`so_acceptances_not_below_published_pn ${notBelow}`);

  say("mel_mil_note notificationTime is on MELS and MILS. It is not a PN field. It does not change the PN class.");
  const mels = await loadNotices("MELS");
  const mils = await loadNotices("MILS");
  say(`mels_row_keys ${mels.keys.join(" ")}`);
  say(`mils_row_keys ${mils.keys.join(" ")}`);
  say(`mels_rows ${mels.notices.length}`);
  say(`mils_rows ${mils.notices.length}`);
  console.error(`progress notices mels ${mels.notices.length} mils ${mils.notices.length} requests ${requests}`);

  const counts = { confirmed_loop: 0, not_a_loop: 0, still_untimeable: 0 };
  let melAfter = 0;
  let milAfter = 0;
  const byUnit = new Map<UnitId, SoAcceptance[]>();
  for (const bid of bids) {
    const list = byUnit.get(bid.unit) ?? [];
    list.push(bid);
    byUnit.set(bid.unit, list);
  }
  for (const bid of bids.sort((a, b) => a.acceptedAt.localeCompare(b.acceptedAt) || a.id - b.id)) {
    const later = (byUnit.get(bid.unit) ?? [])
      .filter((other) => other.id !== bid.id && Date.parse(other.acceptedAt) > Date.parse(bid.acceptedAt))
      .map((other) => ({ id: other.id, atMs: Date.parse(other.acceptedAt) }));
    const { loop, inWindow } = classify({ acceptance: bid, points, laterBidIds: later });
    counts[loop.kind] += 1;
    const melHits = noticesAfter(bid, mels.notices);
    const milHits = noticesAfter(bid, mils.notices);
    melAfter += melHits.length > 0 ? 1 : 0;
    milAfter += milHits.length > 0 ? 1 : 0;
    say(
      `acceptance ${bid.unit} ${bid.id} accepted ${bid.acceptedAt} segments ${bid.segments.length}`,
    );
    say(lineForClass(loop));
    const seenBlob = new Set<string>();
    for (const point of inWindow) {
      if (seenBlob.has(point.blobName)) continue;
      seenBlob.add(point.blobName);
      const same = inWindow.filter((row) => row.blobName === point.blobName);
      const level = same.map((row) => `${row.levelFrom}-${row.levelTo}`).join(",");
      say(
        `pn_snapshot blob ${point.blobName} upload ${point.uploadTime} sp ${point.settlementPeriod} levels ${level}`,
      );
    }
    if (seenBlob.size === 0) say("pn_snapshot none_in_3h");
    say(`mels_notices_in_3h ${melHits.length}`);
    for (const notice of melHits) {
      say(
        `mels_notice at ${notice.notificationTime} seq ${notice.notificationSequence} ${notice.timeFrom} ${notice.levelFrom} to ${notice.timeTo} ${notice.levelTo}`,
      );
    }
    say(`mils_notices_in_3h ${milHits.length}`);
    for (const notice of milHits) {
      say(
        `mils_notice at ${notice.notificationTime} seq ${notice.notificationSequence} ${notice.timeFrom} ${notice.levelFrom} to ${notice.timeTo} ${notice.levelTo}`,
      );
    }
  }

  const ngIds = [...new Set(points.map((point) => point.ng))].sort();
  say(`national_grid_ids ${ngIds.join(" ") || "none"}`);
  const sampleSql = `SELECT * FROM "${NESO_PN}" LIMIT 1`;
  const sample = await getJson(`${NESO}/datastore_search_sql?${new URLSearchParams({ sql: sampleSql })}`);
  const sampleRows =
    isRecord(sample) && isRecord(sample.result) && Array.isArray(sample.result.records)
      ? sample.result.records.filter(isRecord)
      : [];
  const sampleFields = sampleRows[0] ? Object.keys(sampleRows[0]).filter((key) => key !== "_full_text") : [];
  const noticeField = sampleFields.some((key) => /notification|submission|publish/i.test(key));
  say("neso_package obp-non-bm-physical-notifications");
  say(`neso_resource ${NESO_PN}`);
  say(`neso_fields ${sampleFields.join(", ") || "none"}`);
  say(`neso_notification_time_field ${noticeField ? "yes" : "no"}`);
  if (ngIds.length === 0) {
    say("neso_rows_for_these_bm_units 0");
  } else {
    const quoted = ngIds.map((id) => `'${id.replaceAll("'", "''")}'`).join(", ");
    const sql =
      `SELECT "Unit ID" AS unit_id, COUNT(*) AS n FROM "${NESO_PN}" ` +
      `WHERE "Unit ID" IN (${quoted}) GROUP BY "Unit ID"`;
    const neso = await getJson(`${NESO}/datastore_search_sql?${new URLSearchParams({ sql })}`);
    const nesoRows =
      isRecord(neso) && isRecord(neso.result) && Array.isArray(neso.result.records)
        ? neso.result.records.filter(isRecord)
        : [];
    const matched = nesoRows.reduce((sum, row) => sum + (readNumber(row, "n") ?? 0), 0);
    say(`neso_rows_for_these_bm_units ${matched}`);
  }

  say(`class_confirmed_loop ${counts.confirmed_loop}`);
  say(`class_not_a_loop ${counts.not_a_loop}`);
  say(`class_still_untimeable ${counts.still_untimeable}`);
  say(`acceptances_with_mels_notice_after ${melAfter}`);
  say(`acceptances_with_mils_notice_after ${milAfter}`);
  const provable = counts.confirmed_loop + counts.not_a_loop;
  if (provable > 0) {
    say("verdict pass");
    say("verdict_reason a published PN timestamp orders at least one acceptance");
  } else {
    say("verdict fail");
    say(
      "verdict_reason no open PN or FPN source published a second version of a settlement period, so a PN change cannot be ordered against the acceptance",
    );
  }
  say(`elapsed_s ${((Date.now() - started) / 1000).toFixed(1)}`);
  say(`http_requests ${requests}`);
  say(`output_lines ${lines.length}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
