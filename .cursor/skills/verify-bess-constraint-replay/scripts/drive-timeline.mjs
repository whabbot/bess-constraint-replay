#!/usr/bin/env node
import { writeFileSync } from "node:fs";

const base = process.argv[2];
const evidence = process.argv[3];
const playwrightEntry = process.argv[4];

if (base === undefined || evidence === undefined || playwrightEntry === undefined) {
	process.stderr.write("usage: drive-timeline.mjs <baseUrl> <evidenceDir> <playwrightEntry>\n");
	process.exit(1);
}

const { chromium } = await import(playwrightEntry);
const lines = [];
let failed = null;

function note(line) {
	lines.push(line);
	process.stdout.write(`${line}\n`);
}

function fail(line) {
	note(line);
	note("result fail");
	failed = line;
	throw new Error(line);
}

let browser;
try {
	browser = await chromium.launch({
		channel: "chrome",
		headless: true,
		args: ["--no-sandbox", "--disable-dev-shm-usage"],
	});
	const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
	page.setDefaultTimeout(120000);

	const startUrl = `${base}/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX`;
	await page.goto(startUrl, { waitUntil: "domcontentloaded" });
	const opened = new URL(page.url());
	note(`timeline_url ${opened.pathname}${opened.search}`);
	if (
		opened.searchParams.get("date") !== "2026-11-18" ||
		opened.searchParams.get("unit") !== "E_ARBRB-1" ||
		opened.searchParams.get("group") !== "SCOTEX"
	) {
		fail("opened URL is not the SCOTEX day");
	}

	const bodyText = await page.locator("body").innerText();
	if (!bodyText.includes("Constraint-unit proxy")) fail("missing proxy banner");
	note("banner Constraint-unit proxy");
	if (!bodyText.includes("Every cost is an estimate")) fail("missing estimate sentence");
	if (bodyText.toLowerCase().includes("final charge")) fail("page calls the total a final charge");

	const estimate = (await page.locator("p.estimate").innerText()).replace(/\s+/g, " ").trim();
	note(`estimate_text ${estimate}`);
	if (!estimate.startsWith("Estimate total")) fail("estimate label is missing");
	if (!estimate.includes("GBP")) fail("estimate total has no GBP amount");
	if (estimate.includes("not priced")) fail("estimate total is not priced");

	const confirmed = (await page.getByText("Confirmed loops 0. Every loop is unconfirmed.").innerText())
		.replace(/\s+/g, " ")
		.trim();
	note(`loops_text ${confirmed}`);
	if (confirmed !== "Confirmed loops 0. Every loop is unconfirmed.") fail("confirmed loops are not 0");

	const groupValue = await page.locator('input[name="group"]').inputValue();
	const periodValue = await page.locator('input[name="period"]').inputValue();
	note(`group_value ${groupValue}`);
	note(`period_value ${periodValue}`);
	if (groupValue !== "SCOTEX") fail("group input is not SCOTEX");
	if (periodValue !== "32") fail("period input is not 32");

	const panel = (await page.locator("section.counterfactual").innerText()).replace(/\s+/g, " ").trim();
	note(`rule3a_text ${panel}`);
	if (!panel.includes("notApplied")) fail("rule 3A panel is not notApplied");
	if (panel.includes("replayed") || panel.includes("Estimate delta") || panel.includes("GBP") || panel.includes("£")) {
		fail("rule 3A panel contains a pound amount");
	}
	note("panel_currency absent");
	const dayAhead = "SCOTEX at 2026-11-18T15:30:00. Day-ahead limit 3350 MW. Day-ahead flow 3087 MW.";
	if (!panel.includes(dayAhead)) fail("day-ahead limit and flow are missing");
	note(`day_ahead ${dayAhead}`);
	note("rule3a notApplied");

	const cells = (await page.locator("tr", { hasText: "27575" }).first().locator("td").allTextContents()).map((cell) =>
		cell.trim(),
	);
	note(`row ${cells.join(" ")}`);
	if (cells[0] !== "27575" || cells[1] !== "32" || cells[2] !== "-13.533333" || cells[3] !== "-13.533333") {
		fail("acceptance 27575 does not show -13.533333 in both MWh columns");
	}

	const options = await page.locator('select[name="unit"] option').evaluateAll((nodes) =>
		nodes.map((node) => node.value),
	);
	note(`proxy_options ${options.join(" ")}`);
	if (options.join(" ") !== "2__PFLEX002 E_ARBRB-1 V__PHABI010") fail("proxy select is not the three open units");

	await page.screenshot({ path: `${evidence}/timeline.png` });
	note(`screenshot ${evidence}/timeline.png`);

	await Promise.all([
		page.waitForURL(/[?&]unit=2__PFLEX002(?:&|$)/),
		page.locator('select[name="unit"]').selectOption("2__PFLEX002"),
	]);
	const afterUnit = new URL(page.url());
	note(`unit_change_url ${afterUnit.pathname}${afterUnit.search}`);
	if (
		afterUnit.searchParams.get("date") !== "2026-11-18" ||
		afterUnit.searchParams.get("unit") !== "2__PFLEX002" ||
		afterUnit.searchParams.get("group") !== "SCOTEX" ||
		afterUnit.searchParams.get("period") !== "32"
	) {
		fail("unit change did not follow the URL");
	}
	if ((await page.locator("h1").innerText()) !== "2__PFLEX002 on 2026-11-18") {
		fail("unit change did not render the selected unit");
	}

	const group = page.locator('input[name="group"]');
	await group.fill("SSE");
	await Promise.all([
		page.waitForURL(/[?&]group=SSE(?:&|$)/),
		group.dispatchEvent("change"),
	]);
	const afterGroup = new URL(page.url());
	note(`group_change_url ${afterGroup.pathname}${afterGroup.search}`);
	if (afterGroup.searchParams.get("group") !== "SSE" || afterGroup.searchParams.get("unit") !== "2__PFLEX002") {
		fail("group change did not follow the URL");
	}

	const period = page.locator('input[name="period"]');
	await period.fill("31");
	await Promise.all([
		page.waitForURL(/[?&]period=31(?:&|$)/),
		period.dispatchEvent("change"),
	]);
	const afterPeriod = new URL(page.url());
	note(`period_change_url ${afterPeriod.pathname}${afterPeriod.search}`);
	if (afterPeriod.searchParams.get("period") !== "31" || afterPeriod.searchParams.get("group") !== "SSE") {
		fail("period change did not follow the URL");
	}

	await Promise.all([
		page.waitForURL(/[?&]date=2026-11-19(?:&|$)/),
		page.locator('input[name="date"]').fill("2026-11-19"),
	]);
	const afterDate = new URL(page.url());
	note(`date_change_url ${afterDate.pathname}${afterDate.search}`);
	if (afterDate.searchParams.get("date") !== "2026-11-19" || afterDate.searchParams.get("unit") !== "2__PFLEX002") {
		fail("date change did not follow the URL");
	}
	if (!(await page.locator("body").innerText()).includes("This settlement date is not in the open fixture.")) {
		fail("unknown date did not say so");
	}
	note("unknown_date This settlement date is not in the open fixture.");

	await page.goto(`${base}/?date=2026-11-18&unit=2__APOWQ001`, { waitUntil: "domcontentloaded" });
	const outsideText = await page.locator("body").innerText();
	const outsideOptions = await page
		.locator('select[name="unit"] option')
		.evaluateAll((nodes) => nodes.map((node) => node.value));
	if (!outsideText.includes("That unit is not a constraint-unit proxy.")) fail("outside unit was offered as a timeline");
	if (outsideOptions.includes("2__APOWQ001")) fail("outside unit is in the proxy select");
	note("outside_proxy not offered");
	note("result pass");
} catch (err) {
	if (failed === null) {
		note(`error ${err instanceof Error ? err.message : String(err)}`);
		note("result fail");
	}
	process.exitCode = 1;
} finally {
	if (browser !== undefined) await browser.close();
	writeFileSync(`${evidence}/timeline.txt`, `${lines.join("\n")}\n`);
}

if (process.exitCode) process.exit(process.exitCode);
