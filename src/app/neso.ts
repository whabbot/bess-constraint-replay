import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type ConstraintGroupName,
	type DayAheadConstraintHalfHour,
	type Instant,
	constraintGroupName,
	instant,
	megawatt,
} from "../domain.ts";

const RESOURCE_ID = "38a18ec1-9e40-465d-93fb-301e80fd1352";
const DATASTORE_SQL = "https://api.neso.energy/api/3/action/datastore_search_sql";
const CACHE_ROOT = fileURLToPath(new URL("../../cache/neso/day-ahead/", import.meta.url));

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
	return typeof value === "object" && value !== null && !Array.isArray(value);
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

function isEnoent(err: unknown): boolean {
	return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function recordsOf(payload: unknown): unknown[] {
	if (Array.isArray(payload)) return payload;
	if (!isRecord(payload)) return [];
	if (Array.isArray(payload.records)) return payload.records;
	if (isRecord(payload.result) && Array.isArray(payload.result.records)) return payload.result.records;
	return [];
}

function nextCalendarDate(date: string): string {
	const [year, month, day] = date.split("-").map(Number);
	const utc = new Date(Date.UTC(year, month - 1, day + 1));
	return utc.toISOString().slice(0, 10);
}

export function periodStartAt(date: string, period: number): Instant {
	const minutes = (period - 1) * 30;
	const hour = Math.floor(minutes / 60);
	const minute = minutes % 60;
	return instant(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`);
}

export function parseDayAheadRecords(payload: unknown): readonly DayAheadConstraintHalfHour[] {
	const rows: DayAheadConstraintHalfHour[] = [];
	for (const item of recordsOf(payload)) {
		if (!isRecord(item)) continue;
		const groupText = textOrNull(item["Constraint Group"]);
		const atText = textOrNull(item["Date_ Time GMT_BST"]);
		const limit = finiteOrNull(item.Limit_MW);
		const flow = finiteOrNull(item.Flow_MW);
		if (groupText === null || atText === null || limit === null || flow === null) continue;
		if (!atText.includes("T") || !Number.isFinite(Date.parse(atText))) continue;
		rows.push({
			group: constraintGroupName(groupText),
			at: instant(atText),
			limitMw: megawatt(limit),
			flowMw: megawatt(flow),
		});
	}
	return rows;
}

export function selectDayAhead(
	rows: readonly DayAheadConstraintHalfHour[],
	group: ConstraintGroupName,
	at: Instant,
): DayAheadConstraintHalfHour | null {
	return rows.find((row) => row.group === group && row.at === at) ?? null;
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

function dayAheadUrl(date: string): string {
	const sql =
		`SELECT "_id", "Constraint Group", "Date_ Time GMT_BST", "Limit_MW", "Flow_MW" ` +
		`FROM "${RESOURCE_ID}" ` +
		`WHERE "Date_ Time GMT_BST" >= '${date}T00:00:00' ` +
		`AND "Date_ Time GMT_BST" < '${nextCalendarDate(date)}T00:00:00'`;
	return `${DATASTORE_SQL}?${new URLSearchParams({ sql })}`;
}

export async function loadDayAhead(
	date: string,
): Promise<{ readonly rows: readonly DayAheadConstraintHalfHour[]; readonly httpRequests: number }> {
	const counter = { n: 0 };
	const text = await cachedText(`${CACHE_ROOT}${date}.json`, dayAheadUrl(date), counter);
	if (text === null) return { rows: [], httpRequests: counter.n };
	return { rows: parseDayAheadRecords(JSON.parse(text)), httpRequests: counter.n };
}
