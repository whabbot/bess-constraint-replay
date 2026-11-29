import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type SettlementDate, settlementDate } from "./domain.ts";
import {
  boalfPath,
  boalfUrl,
  idsMissingFromBody,
  isFortyEightPeriodDay,
  periodPath,
  periodUrl,
  proxyFingerprint,
  proxiesFromBodies,
  reduceProxyBodies,
  referencePath,
  referenceUrl,
  settlementDatesInclusive,
} from "./elexon.ts";

const CACHE_ROOT = fileURLToPath(new URL("../cache/elexon/", import.meta.url));
const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/proxy/2026-11-18/", import.meta.url));

type Role = "reference" | "MDO" | "MDB" | "BOALF";

type Slot = {
  readonly url: string;
  readonly path: string;
  readonly role: Role;
};

type DayLoad = {
  readonly proxies: ReturnType<typeof proxiesFromBodies>;
  readonly httpRequests: number;
  readonly warmReadMs: number;
  readonly reference: unknown;
  readonly mdo: readonly unknown[];
  readonly mdb: readonly unknown[];
  readonly boalf: unknown;
  readonly body: string;
  readonly missing: readonly string[];
};

let httpRequests = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function isEnoent(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) throw new Error("pool index");
      out[index] = await fn(item);
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

async function fetchText(url: string): Promise<string> {
  let delay = 1000;
  let last = "no response";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    httpRequests += 1;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "bess-constraint-replay" },
      });
      const text = await res.text();
      if (!res.ok) {
        last = `${res.status} ${text.slice(0, 300)}`;
        if ([429, 500, 502, 503].includes(res.status) && attempt < 3) {
          await sleep(delay);
          delay *= 2;
          continue;
        }
        throw new Error(`GET ${url}\n${last}`);
      }
      return text;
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

async function ensureSlot(slot: Slot): Promise<void> {
  const path = resolve(CACHE_ROOT, slot.path);
  try {
    await access(path);
    return;
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  const text = await fetchText(slot.url);
  JSON.parse(text);
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, text);
  await rename(temp, path);
}

function daySlots(date: SettlementDate): Slot[] {
  const slots: Slot[] = [{ url: referenceUrl(), path: referencePath(), role: "reference" }];
  for (let period = 1; period <= 48; period += 1) {
    slots.push({ url: periodUrl("MDO", date, period), path: periodPath("MDO", date, period), role: "MDO" });
    slots.push({ url: periodUrl("MDB", date, period), path: periodPath("MDB", date, period), role: "MDB" });
  }
  slots.push({ url: boalfUrl(date), path: boalfPath(date), role: "BOALF" });
  return slots;
}

function parseJsonText(text: string): unknown {
  return JSON.parse(text);
}

async function loadDay(date: SettlementDate): Promise<DayLoad> {
  const before = httpRequests;
  const slots = daySlots(date);
  await mapPool(slots, 6, (slot) => ensureSlot(slot));
  const fetched = httpRequests - before;
  const started = performance.now();
  const texts = await mapPool(slots, 6, (slot) => readFile(resolve(CACHE_ROOT, slot.path), "utf8"));
  const parsed = texts.map(parseJsonText);
  const mdo: unknown[] = [];
  const mdb: unknown[] = [];
  let reference: unknown;
  let boalf: unknown;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    const payload = parsed[index];
    if (slot === undefined || payload === undefined) throw new Error("day slot");
    if (slot.role === "reference") reference = payload;
    else if (slot.role === "MDO") mdo.push(payload);
    else if (slot.role === "MDB") mdb.push(payload);
    else boalf = payload;
  }
  if (reference === undefined || boalf === undefined) throw new Error("day body missing");
  const proxies = proxiesFromBodies({ day: date, reference, mdo, mdb, boalf });
  const body = texts.join("\n");
  const missing = idsMissingFromBody(
    proxies.map((proxy) => proxy.unit.elexonId),
    body,
  );
  return {
    proxies,
    httpRequests: fetched,
    warmReadMs: performance.now() - started,
    reference,
    mdo,
    mdb,
    boalf,
    body,
    missing,
  };
}

function printDay(date: SettlementDate, load: DayLoad): boolean {
  console.log(`settlement_date ${date}`);
  if (load.missing.length > 0) {
    console.error(`unit id not in response body: ${load.missing.join(" ")}`);
    console.log(`http_requests ${load.httpRequests}`);
    console.log(`warm_read_ms ${load.warmReadMs.toFixed(3)}`);
    console.log("result fail");
    return false;
  }
  for (const proxy of load.proxies) console.log(`constraintUnitProxy ${proxy.unit.elexonId}`);
  console.log(`http_requests ${load.httpRequests}`);
  console.log(`warm_read_ms ${load.warmReadMs.toFixed(3)}`);
  const pass = !(load.httpRequests === 0 && load.warmReadMs >= 1000);
  console.log(pass ? "result pass" : "result fail");
  return pass;
}

async function writeFixtures(date: SettlementDate, load: DayLoad): Promise<void> {
  if (date !== "2026-11-18") throw new Error("the committed fixture is only written for 2026-11-18");
  const reduced = reduceProxyBodies({
    day: date,
    reference: load.reference,
    mdo: load.mdo,
    mdb: load.mdb,
    boalf: load.boalf,
  });
  const fromReduced = proxiesFromBodies({
    day: date,
    reference: reduced.reference,
    mdo: [reduced.mdo],
    mdb: [reduced.mdb],
    boalf: reduced.boalf,
  });
  const fullPrint = proxyFingerprint(load.proxies);
  const reducedPrint = proxyFingerprint(fromReduced);
  if (fullPrint !== reducedPrint) {
    throw new Error(`fixture reduction changed the proxy set\n${fullPrint}\n${reducedPrint}`);
  }
  await mkdir(FIXTURE_DIR, { recursive: true });
  await writeFile(resolve(FIXTURE_DIR, "reference.json"), `${JSON.stringify(reduced.reference, null, 2)}\n`);
  await writeFile(resolve(FIXTURE_DIR, "mdo.json"), `${JSON.stringify(reduced.mdo, null, 2)}\n`);
  await writeFile(resolve(FIXTURE_DIR, "mdb.json"), `${JSON.stringify(reduced.mdb, null, 2)}\n`);
  await writeFile(resolve(FIXTURE_DIR, "boalf.json"), `${JSON.stringify(reduced.boalf, null, 2)}\n`);
  console.log(`wrote ${FIXTURE_DIR}`);
}

function option(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${name}`);
  return value;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const write = args.includes("--write-fixtures");
  const fromArg = option(args, "--from");
  const toArg = option(args, "--to");
  const positional = args.find((arg) => /^\d{4}-\d{2}-\d{2}$/.test(arg));
  const dates =
    fromArg !== null || toArg !== null
      ? settlementDatesInclusive(
          settlementDate(fromArg ?? toArg ?? ""),
          settlementDate(toArg ?? fromArg ?? ""),
        )
      : [settlementDate(positional ?? "2026-11-18")];
  if (write && (dates.length !== 1 || dates[0] !== "2026-11-18")) {
    throw new Error("fixtures are written only for 2026-11-18");
  }
  let pass = true;
  for (const date of dates) {
    if (!isFortyEightPeriodDay(date)) {
      console.error(`${date} is a clock-change settlement day. This check refuses 46-period and 50-period days.`);
      return 1;
    }
    const load = await loadDay(date);
    if (!printDay(date, load)) pass = false;
    if (write) await writeFixtures(date, load);
  }
  return pass ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && existsSync(entry) && fileURLToPath(import.meta.url) === realpathSync(resolve(entry))) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.stack ?? err.message : String(err));
      process.exit(1);
    },
  );
}
