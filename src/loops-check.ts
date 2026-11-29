import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { priceSystemBid } from "./cost.ts";
import {
  type GbpPerMwh,
  type NonNegativeMwh,
  type NonPositiveMwh,
  type SystemBid,
  acceptanceId,
  elexonBmUnitId,
  gbpPerMwh,
  instant,
  nonNegativeMwh,
  nonPositiveMwh,
  periodIndex,
  settlementDate,
  settlementDay,
  settlementPeriod,
} from "./domain.ts";
import { parseVolumeFixture, type VolumeFixture } from "./fixture.ts";
import { detectLoops, systemBidsFromVolumes } from "./loops.ts";

const BASE = "https://data.elexon.co.uk/bmrs/api/v1";
const DATE = "2026-11-18";
const UNIT_ID = "E_ARBRB-1";
const ACCEPTANCE = 27575;
const PERIOD = 32;
const SPIKE_NET_GBP = 1443.210703;
const FIXTURE_PATH = fileURLToPath(new URL("../fixtures/2026-11-18.json", import.meta.url));

type Row = Record<string, unknown>;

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

function finiteOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return value;
}

function pairVolumes(row: Row): Row | null {
  return isRecord(row.pairVolumes) ? row.pairVolumes : null;
}

function priceKey(unit: string, acceptance: number, pair: number): string {
  return `${unit}|${acceptance}|${pair}`;
}

type PriceHit = { readonly bidPrice: number | null; readonly offerPrice: number | null };

function priceIndex(rows: readonly Row[]): Map<string, PriceHit> {
  const index = new Map<string, PriceHit>();
  for (const row of rows) {
    const unit = textOrNull(row.bmUnit);
    const acceptance = finiteOrNull(row.acceptanceNumber);
    const pair = finiteOrNull(row.bidOfferPairId);
    if (unit === null || acceptance === null || pair === null) continue;
    index.set(priceKey(unit, acceptance, pair), {
      bidPrice: finiteOrNull(row.bidPrice),
      offerPrice: finiteOrNull(row.offerPrice),
    });
  }
  return index;
}

function fmt(value: number): string {
  return value.toFixed(6);
}

function loadFixture(): VolumeFixture {
  return parseVolumeFixture(JSON.parse(readFileSync(FIXTURE_PATH, "utf8")));
}

function classify(fixture: VolumeFixture): {
  readonly confirmed: number;
  readonly unconfirmed: number;
  readonly elapsedMs: number;
} {
  const started = performance.now();
  let confirmed = 0;
  let unconfirmed = 0;
  for (const unit of fixture.units) {
    const bids = systemBidsFromVolumes({
      day: fixture.day,
      unit: unit.elexonId,
      acceptances: unit.acceptances,
      published: unit.published,
    });
    const findings = detectLoops({
      bids,
      publicPns: [unit.publicPn],
      timestampedRises: [],
    });
    for (const finding of findings) {
      if (finding.kind === "confirmed") {
        if (finding.fpn.submittedAt.length === 0) throw new Error("confirmed loop without submittedAt");
        confirmed += 1;
      } else if (finding.kind === "unconfirmed") {
        unconfirmed += 1;
      }
    }
  }
  return { confirmed, unconfirmed, elapsedMs: performance.now() - started };
}

function acceptanceTime(fixture: VolumeFixture): string {
  const unit = fixture.units.find((row) => row.elexonId === UNIT_ID);
  const found = unit?.acceptances.find((row) => row.id === ACCEPTANCE);
  if (found === undefined) throw new Error(`fixture has no ${UNIT_ID} acceptance ${ACCEPTANCE}`);
  return found.acceptedAt;
}

async function liveNet(fixture: VolumeFixture): Promise<{ readonly kind: string; readonly netGbp: number }> {
  const boav = rowsOf(
    await getJson(
      `${BASE}/balancing/settlement/acceptance/volumes/all/bid/${DATE}?bmUnit=${encodeURIComponent(UNIT_ID)}`,
    ),
  );
  const prices = priceIndex(
    rowsOf(await getJson(`${BASE}/balancing/settlement/acceptances/all/${DATE}/${PERIOD}`)),
  );
  const offers = rowsOf(
    await getJson(`${BASE}/balancing/settlement/acceptance/volumes/all/offer/${DATE}/${PERIOD}`),
  );
  const chosen = boav.find(
    (row) =>
      finiteOrNull(row.acceptanceId) === ACCEPTANCE &&
      finiteOrNull(row.settlementPeriod) === PERIOD &&
      textOrNull(row.bmUnit) === UNIT_ID,
  );
  if (chosen === undefined) throw new Error(`BOAV has no ${UNIT_ID} acceptance ${ACCEPTANCE} period ${PERIOD}`);
  const signed = finiteOrNull(chosen.totalVolumeAccepted);
  if (signed === null || !(signed < 0)) throw new Error(`bad signed volume ${String(chosen.totalVolumeAccepted)}`);
  const volumes = pairVolumes(chosen);
  const bidPrices: { pair: number; price: GbpPerMwh; volumeMwh: NonPositiveMwh }[] = [];
  for (let pair = 1; pair <= 6; pair += 1) {
    const volume = finiteOrNull(volumes?.[`negative${pair}`]);
    if (volume === null || volume === 0) continue;
    const price = prices.get(priceKey(UNIT_ID, ACCEPTANCE, -pair))?.bidPrice;
    if (price === undefined || price === null) throw new Error(`missing bid price for pair ${-pair}`);
    bidPrices.push({ pair: -pair, price: gbpPerMwh(price), volumeMwh: nonPositiveMwh(volume) });
  }
  const acceptedOffers: { volumeMwh: NonNegativeMwh; price: GbpPerMwh }[] = [];
  for (const row of offers) {
    const unit = textOrNull(row.bmUnit);
    const acceptance = finiteOrNull(row.acceptanceId);
    if (unit === null || acceptance === null) throw new Error("bad offer row");
    const offerVolumes = pairVolumes(row);
    for (let pair = 1; pair <= 6; pair += 1) {
      const volume = finiteOrNull(offerVolumes?.[`positive${pair}`]);
      if (volume === null || volume === 0) continue;
      const price = prices.get(priceKey(unit, acceptance, pair))?.offerPrice;
      if (price === undefined || price === null) {
        throw new Error(`missing offer price ${unit} ${acceptance} pair ${pair}`);
      }
      acceptedOffers.push({ volumeMwh: nonNegativeMwh(volume), price: gbpPerMwh(price) });
    }
  }
  const day = settlementDay(settlementDate(DATE), 48);
  const bid: SystemBid = {
    kind: "systemBid",
    acceptanceId: acceptanceId(ACCEPTANCE),
    acceptedAt: instant(acceptanceTime(fixture)),
    unit: elexonBmUnitId(UNIT_ID),
    period: settlementPeriod(day, periodIndex(PERIOD)),
    volumeMwh: nonPositiveMwh(signed),
  };
  const priced = priceSystemBid({ bid, bidPrices, acceptedOffers });
  if (priced.kind === "missingOfferPrice") {
    return { kind: priced.kind, netGbp: Number.NaN };
  }
  return { kind: priced.kind, netGbp: priced.netGbp };
}

async function main(): Promise<number> {
  const live = process.argv.slice(2).includes("--live");
  const fixture = loadFixture();
  const classified = classify(fixture);
  console.log(`confirmed_findings ${classified.confirmed}`);
  console.log(`unconfirmed_findings ${classified.unconfirmed}`);
  console.log(`classify_ms ${classified.elapsedMs.toFixed(3)}`);
  let moneyOk = true;
  if (live) {
    const priced = await liveNet(fixture);
    const gap = Math.abs(priced.netGbp - SPIKE_NET_GBP);
    console.log(`label ${priced.kind}`);
    console.log(`acceptance ${ACCEPTANCE}`);
    console.log(`settlement_period ${PERIOD}`);
    console.log(`net_gbp ${fmt(priced.netGbp)}`);
    console.log(`abs_gap_gbp ${fmt(gap)}`);
    moneyOk = priced.kind === "systemBidCostEstimate" && gap < 0.01;
  }
  const pass = classified.confirmed === 0 && classified.elapsedMs < 100 && moneyOk;
  console.log(pass ? "result pass" : "result fail");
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
