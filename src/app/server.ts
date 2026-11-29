import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { constraintGroupName, periodIndex } from "../domain.ts";
import { proxiesFromBodies } from "../elexon.ts";
import { parseVolumeFixture, type VolumeFixture } from "../fixture.ts";
import { systemBidsFromVolumes } from "../loops.ts";
import { buildDayScreen } from "./day.ts";
import { loadDayAhead, periodStartAt, selectDayAhead } from "./neso.ts";
import { loadQuotes } from "./prices.ts";
import { Timeline } from "./Timeline.tsx";

const FIXTURE_PATH = fileURLToPath(new URL("../../fixtures/2026-11-18.json", import.meta.url));
const PROXY_DIR = fileURLToPath(new URL("../../fixtures/proxy/2026-11-18/", import.meta.url));
const CSS_PATH = fileURLToPath(new URL("./screen.css", import.meta.url));

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function readJson(path: string): Promise<unknown> {
	return JSON.parse(await readFile(path, "utf8"));
}

function queryValue(req: IncomingMessage, name: string, fallback: string): string {
	const url = new URL(req.url ?? "/", "http://127.0.0.1");
	const value = url.searchParams.get(name);
	if (value === null || value.length === 0) return fallback;
	return value;
}

function periodsFor(fixture: VolumeFixture, unitId: string): number[] {
	const unit = fixture.units.find((row) => row.elexonId === unitId);
	if (unit === undefined) return [];
	const bids = systemBidsFromVolumes({
		day: fixture.day,
		unit: unit.elexonId,
		acceptances: unit.acceptances,
		published: unit.published,
	});
	return [...new Set(bids.map((bid) => bid.period.index))].sort((left, right) => left - right);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const started = performance.now();
	const date = queryValue(req, "date", "2026-11-18");
	const unitId = queryValue(req, "unit", "E_ARBRB-1");
	const groupText = queryValue(req, "group", "SCOTEX");
	const periodText = queryValue(req, "period", "32");
	if (!DATE.test(date)) {
		res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("bad settlement date");
		return;
	}
	const periodNumber = Number(periodText);
	if (!Number.isSafeInteger(periodNumber) || periodNumber < 1 || periodNumber > 48) {
		res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
		res.end("bad settlement period");
		return;
	}
	const fixture = parseVolumeFixture(await readJson(FIXTURE_PATH));
	const proxies = proxiesFromBodies({
		day: fixture.day.date,
		reference: await readJson(`${PROXY_DIR}reference.json`),
		mdo: [await readJson(`${PROXY_DIR}mdo.json`)],
		mdb: [await readJson(`${PROXY_DIR}mdb.json`)],
		boalf: await readJson(`${PROXY_DIR}boalf.json`),
	});
	const offered = date === fixture.day.date && proxies.some((proxy) => proxy.unit.elexonId === unitId);
	const quotes = offered
		? await loadQuotes({ date, unitId, periods: periodsFor(fixture, unitId) })
		: { quotes: [], httpRequests: 0 };
	const group = constraintGroupName(groupText);
	const period = periodIndex(periodNumber);
	const neso = await loadDayAhead(date);
	const dayAhead = selectDayAhead(neso.rows, group, periodStartAt(date, periodNumber));
	const model = buildDayScreen({
		fixture,
		proxies,
		date,
		unitId,
		quotes: quotes.quotes,
		group,
		period,
		marked: [],
		dayAhead,
	});
	const css = await readFile(CSS_PATH, "utf8");
	const body = renderToStaticMarkup(createElement(Timeline, { model }));
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Constraint replay ${model.date}</title><style>${css}</style></head><body>${body}</body></html>`;
	const loadMs = performance.now() - started;
	console.log(
		`load_ms ${loadMs.toFixed(3)} http_requests ${quotes.httpRequests} neso_http_requests ${neso.httpRequests} date ${date} unit ${unitId} group ${group} period ${periodNumber}`,
	);
	res.writeHead(200, {
		"Content-Type": "text/html; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Day-Load-Ms": loadMs.toFixed(3),
		"X-Http-Requests": String(quotes.httpRequests),
	});
	res.end(html);
}

export function start(port: number): ReturnType<typeof createServer> {
	const server = createServer((req, res) => {
		handle(req, res).catch((err: unknown) => {
			console.error(err instanceof Error ? err.stack ?? err.message : String(err));
			if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("day view failed");
		});
	});
	server.listen(port, "127.0.0.1");
	return server;
}

const entry = process.argv[1];
if (entry !== undefined && existsSync(entry) && fileURLToPath(import.meta.url) === realpathSync(resolve(entry))) {
	const port = Number(process.env.PORT ?? 4173);
	start(port);
	console.log(`timeline http://127.0.0.1:${port}/`);
}
