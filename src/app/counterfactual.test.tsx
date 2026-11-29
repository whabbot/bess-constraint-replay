import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { constraintGroupName, periodIndex } from "../domain.ts";
import { proxiesFromBodies } from "../elexon.ts";
import { parseVolumeFixture } from "../fixture.ts";
import { Counterfactual } from "./Counterfactual.tsx";
import { buildDayScreen } from "./day.ts";
import { parseDayAheadRecords, periodStartAt, selectDayAhead } from "./neso.ts";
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

const nesoPayload = {
	success: true,
	result: {
		records: [
			{
				_id: 768532,
				"Constraint Group": "SCOTEX",
				"Date_ Time GMT_BST": "2026-11-18T15:30:00",
				Limit_MW: 3350,
				Flow_MW: "3087",
			},
		],
	},
};

describe("NESO day-ahead parse", () => {
	it("parses Limit_MW as a number and Flow_MW as a numeric string", () => {
		const at = periodStartAt("2026-11-18", 32);
		assert.equal(at, "2026-11-18T15:30:00");
		const row = selectDayAhead(
			parseDayAheadRecords(nesoPayload),
			constraintGroupName("SCOTEX"),
			at,
		);
		assert.ok(row);
		assert.equal(row.limitMw, 3350);
		assert.equal(row.flowMw, 3087);
		assert.equal(row.at, "2026-11-18T15:30:00");
	});
});

describe("counterfactual panel", () => {
	it("renders notApplied with NESO limit and flow and no pound delta", () => {
		const dayAhead = selectDayAhead(
			parseDayAheadRecords(nesoPayload),
			constraintGroupName("SCOTEX"),
			periodStartAt("2026-11-18", 32),
		);
		const model = buildDayScreen({
			fixture,
			proxies,
			date: "2026-11-18",
			unitId: "E_ARBRB-1",
			quotes: [],
			group: constraintGroupName("SCOTEX"),
			period: periodIndex(32),
			marked: [],
			dayAhead,
		});
		assert.equal(model.rule3a.kind, "notApplied");
		assert.equal("deltaGbp" in model.rule3a, false);

		const panel = renderToStaticMarkup(
			createElement(Counterfactual, {
				group: model.group,
				period: model.period,
				result: model.rule3a,
				dayAhead: model.dayAhead,
			}),
		);
		assert.match(panel, /notApplied/);
		assert.match(panel, /3350/);
		assert.match(panel, /3087/);
		assert.match(panel, /day-ahead-constraint-flows-and-limits/);
		assert.doesNotMatch(panel, /GBP|£/);

		const page = renderToStaticMarkup(createElement(Timeline, { model }));
		assert.match(page, /notApplied/);
		assert.match(page, /3350/);
		assert.match(page, /3087/);
		assert.match(page, /name="group"/);
		assert.match(page, /name="period"/);
		assert.match(page, /requestSubmit\(\)/);
	});
});
