import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	acceptanceId,
	gbpPerMwh,
	nonNegativeMwh,
	nonPositiveMwh,
	periodIndex,
} from "../domain.ts";
import { proxiesFromBodies } from "../elexon.ts";
import { parseVolumeFixture } from "../fixture.ts";
import { buildDayScreen, type BidQuote } from "./day.ts";
import { Timeline } from "./Timeline.tsx";

const fixturePath = fileURLToPath(new URL("../../fixtures/2026-11-18.json", import.meta.url));
const proxyDir = fileURLToPath(new URL("../../fixtures/proxy/2026-11-18/", import.meta.url));

function readJson(path: string): unknown {
	return JSON.parse(readFileSync(path, "utf8"));
}

const fixture = parseVolumeFixture(readJson(fixturePath));
const proxies = proxiesFromBodies({
	day: fixture.day.date,
	reference: readJson(`${proxyDir}reference.json`),
	mdo: [readJson(`${proxyDir}mdo.json`)],
	mdb: [readJson(`${proxyDir}mdb.json`)],
	boalf: readJson(`${proxyDir}boalf.json`),
});

const arboryQuote: BidQuote = {
	acceptanceId: acceptanceId(27575),
	period: periodIndex(32),
	bidPrices: [
		{
			pair: -1,
			price: gbpPerMwh(171.78),
			volumeMwh: nonPositiveMwh(-13.533333333333333),
		},
	],
	acceptedOffers: [{ volumeMwh: nonNegativeMwh(535.202305), price: gbpPerMwh(278.421185) }],
};

describe("timeline view", () => {
	it("renders the proxy banner, the estimate label, and acceptance 27575", () => {
		const model = buildDayScreen({
			fixture,
			proxies,
			date: "2026-11-18",
			unitId: "E_ARBRB-1",
			quotes: [arboryQuote],
		});
		const row = model.rows.find((item) => item.acceptanceId === 27575 && item.period === 32);
		assert.ok(row);
		assert.equal(row.publishedText, "-13.533333");
		assert.equal(row.computedText, "-13.533333");
		assert.equal(model.confirmedLoops, 0);
		assert.equal(model.pricedBids, 1);
		assert.equal(model.unpricedBids, 28);
		assert.ok(model.estimateTotalGbp !== null);
		assert.ok(Math.abs(model.estimateTotalGbp - 1443.210703) < 0.01);

		const html = renderToStaticMarkup(createElement(Timeline, { model }));
		assert.match(html, /Constraint-unit proxy/);
		assert.match(html, /Every loop is unconfirmed/);
		assert.match(html, /Every cost is an estimate/);
		assert.match(html, /Estimate total 1443\.21 GBP/);
		assert.match(html, /Confirmed loops 0/);
		assert.match(html, /27575[\s\S]*-13\.533333[\s\S]*-13\.533333/);
		assert.doesNotMatch(html, /final charge/i);
		assert.equal(model.proxies.map((proxy) => proxy.elexonId).join(" "), "2__PFLEX002 E_ARBRB-1 V__PHABI010");
		assert.doesNotMatch(html, /2__APOWQ001/);
		for (const proxy of model.proxies) {
			assert.match(html, new RegExp(`<option[^>]*value="${proxy.elexonId}"`));
		}
	});

	it("sets the date control and the selected unit from the query", () => {
		const model = buildDayScreen({
			fixture,
			proxies,
			date: "2026-11-18",
			unitId: "E_ARBRB-1",
			quotes: [],
		});
		const html = renderToStaticMarkup(createElement(Timeline, { model }));
		const date = html.match(/<input[^>]*name="date"[^>]*>/)?.[0];
		assert.ok(date);
		assert.match(date, /value="2026-11-18"/);
		const option = html.match(/<option[^>]*value="E_ARBRB-1"[^>]*>/)?.[0];
		assert.ok(option);
		assert.match(option, /selected/);
		assert.match(html, /requestSubmit\(\)/);
		assert.doesNotMatch(html, /<button/);
	});

	it("keeps the URL unit selected when the date is outside the fixture", () => {
		const model = buildDayScreen({
			fixture,
			proxies,
			date: "2026-11-10",
			unitId: "2__PFLEX002",
			quotes: [],
		});
		assert.equal(model.unavailable, "unknownDate");
		assert.equal(model.rows.length, 0);
		const html = renderToStaticMarkup(createElement(Timeline, { model }));
		const date = html.match(/<input[^>]*name="date"[^>]*>/)?.[0];
		assert.ok(date);
		assert.match(date, /value="2026-11-10"/);
		const option = html.match(/<option[^>]*value="2__PFLEX002"[^>]*>/)?.[0];
		assert.ok(option);
		assert.match(option, /selected/);
		assert.match(html, /not in the open fixture/);
		assert.doesNotMatch(html, /<h1/);
	});

	it("does not offer a unit outside the proxy set", () => {
		const model = buildDayScreen({
			fixture,
			proxies,
			date: "2026-11-18",
			unitId: "2__APOWQ001",
			quotes: [],
		});
		assert.equal(model.unavailable, "notAProxy");
		assert.equal(model.rows.length, 0);
		const html = renderToStaticMarkup(createElement(Timeline, { model }));
		assert.match(html, /not a constraint-unit proxy/);
		assert.doesNotMatch(html, /<option[^>]*value="2__APOWQ001"/);
		assert.match(html, /Constraint-unit proxy/);
		assert.match(html, /Estimate total/);
	});
});
