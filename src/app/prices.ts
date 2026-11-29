import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type GbpPerMwh,
	type NonNegativeMwh,
	type NonPositiveMwh,
	acceptanceId,
	gbpPerMwh,
	nonNegativeMwh,
	nonPositiveMwh,
	periodIndex,
} from "../domain.ts";
import type { BidQuote } from "./day.ts";

const BASE = "https://data.elexon.co.uk/bmrs/api/v1";
const CACHE_ROOT = fileURLToPath(new URL("../../cache/day-view/", import.meta.url));

type Row = Record<string, unknown>;

type PriceHit = { readonly bidPrice: number | null; readonly offerPrice: number | null };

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

function isEnoent(err: unknown): boolean {
	return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function fetchText(url: string, counter: { n: number }): Promise<string> {
	let delay = 1000;
	let last = "no response";
	for (let attempt = 0; attempt < 4; attempt += 1) {
		counter.n += 1;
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
			JSON.parse(text);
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

async function cachedText(path: string, url: string, counter: { n: number }): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch (err) {
		if (!isEnoent(err)) throw err;
	}
	try {
		const text = await fetchText(url, counter);
		await mkdir(dirname(path), { recursive: true });
		const temp = `${path}.${process.pid}.tmp`;
		await writeFile(temp, text);
		await rename(temp, path);
		return text;
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		return null;
	}
}

export function quotesFromBodies(input: {
	readonly unitId: string;
	readonly boav: unknown;
	readonly periods: readonly {
		readonly period: number;
		readonly acceptances: unknown;
		readonly offers: unknown;
	}[];
}): readonly BidQuote[] {
	const byPeriod = new Map(input.periods.map((period) => [period.period, period]));
	const quotes: BidQuote[] = [];
	for (const row of rowsOf(input.boav)) {
		if (textOrNull(row.bmUnit) !== input.unitId) continue;
		const acceptance = finiteOrNull(row.acceptanceId);
		const periodNumber = finiteOrNull(row.settlementPeriod);
		const signed = finiteOrNull(row.totalVolumeAccepted);
		if (
			acceptance === null ||
			periodNumber === null ||
			signed === null ||
			!(signed < 0) ||
			!Number.isSafeInteger(acceptance) ||
			!Number.isSafeInteger(periodNumber)
		) {
			continue;
		}
		const period = byPeriod.get(periodNumber);
		if (period === undefined) continue;
		const prices = priceIndex(rowsOf(period.acceptances));
		const volumes = pairVolumes(row);
		const bidPrices: {
			pair: number;
			price: GbpPerMwh;
			volumeMwh: NonPositiveMwh;
		}[] = [];
		let bidPriced = true;
		for (let pair = 1; pair <= 6; pair += 1) {
			const volume = finiteOrNull(volumes?.[`negative${pair}`]);
			if (volume === null || volume === 0) continue;
			if (volume > 0) {
				bidPriced = false;
				break;
			}
			const price = prices.get(priceKey(input.unitId, acceptance, -pair))?.bidPrice;
			if (price === undefined || price === null) {
				bidPriced = false;
				break;
			}
			bidPrices.push({ pair: -pair, price: gbpPerMwh(price), volumeMwh: nonPositiveMwh(volume) });
		}
		if (!bidPriced || bidPrices.length === 0) continue;
		const acceptedOffers: { volumeMwh: NonNegativeMwh; price: GbpPerMwh }[] = [];
		let offersPriced = true;
		for (const offer of rowsOf(period.offers)) {
			const unit = textOrNull(offer.bmUnit);
			const offerAcceptance = finiteOrNull(offer.acceptanceId);
			if (unit === null || offerAcceptance === null) continue;
			const offerVolumes = pairVolumes(offer);
			for (let pair = 1; pair <= 6; pair += 1) {
				const volume = finiteOrNull(offerVolumes?.[`positive${pair}`]);
				if (volume === null || volume === 0) continue;
				if (volume < 0) {
					offersPriced = false;
					break;
				}
				const price = prices.get(priceKey(unit, offerAcceptance, pair))?.offerPrice;
				if (price === undefined || price === null) {
					offersPriced = false;
					break;
				}
				acceptedOffers.push({ volumeMwh: nonNegativeMwh(volume), price: gbpPerMwh(price) });
			}
			if (!offersPriced) break;
		}
		if (!offersPriced) continue;
		const quote: BidQuote = {
			acceptanceId: acceptanceId(acceptance),
			period: periodIndex(periodNumber),
			bidPrices,
			acceptedOffers,
		};
		quotes.push(quote);
	}
	return quotes;
}

function boavUrl(date: string, unitId: string): string {
	return `${BASE}/balancing/settlement/acceptance/volumes/all/bid/${date}?bmUnit=${encodeURIComponent(unitId)}`;
}

function acceptancesUrl(date: string, period: number): string {
	return `${BASE}/balancing/settlement/acceptances/all/${date}/${period}`;
}

function offersUrl(date: string, period: number): string {
	return `${BASE}/balancing/settlement/acceptance/volumes/all/offer/${date}/${period}`;
}

export async function loadQuotes(input: {
	readonly date: string;
	readonly unitId: string;
	readonly periods: readonly number[];
}): Promise<{ readonly quotes: readonly BidQuote[]; readonly httpRequests: number }> {
	const counter = { n: 0 };
	const root = `${CACHE_ROOT}${input.date}`;
	const boavText = await cachedText(
		`${root}/${input.unitId}/boav-bid.json`,
		boavUrl(input.date, input.unitId),
		counter,
	);
	if (boavText === null) return { quotes: [], httpRequests: counter.n };
	const periods: {
		period: number;
		acceptances: unknown;
		offers: unknown;
	}[] = [];
	for (const period of input.periods) {
		const acceptances = await cachedText(
			`${root}/acceptances/${period}.json`,
			acceptancesUrl(input.date, period),
			counter,
		);
		const offers = await cachedText(`${root}/offers/${period}.json`, offersUrl(input.date, period), counter);
		if (acceptances === null || offers === null) continue;
		periods.push({ period, acceptances: JSON.parse(acceptances), offers: JSON.parse(offers) });
	}
	return {
		quotes: quotesFromBodies({ unitId: input.unitId, boav: JSON.parse(boavText), periods }),
		httpRequests: counter.n,
	};
}
