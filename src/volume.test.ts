import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  acceptance,
  acceptanceId,
  elexonBmUnitId,
  instant,
  megawatt,
  mwPoint,
  periodIndex,
  publicPn,
  settlementDate,
  settlementDay,
  settlementPeriod,
} from "./domain.ts";
import { parseVolumeFixture } from "./fixture.ts";
import { periodInterval, settleBidVolume } from "./volume.ts";

const day = settlementDay(settlementDate("2026-11-18"), 48);
const period1 = settlementPeriod(day, periodIndex(1));
const flatPn = publicPn({
  unit: elexonBmUnitId("E_TEST"),
  points: [
    mwPoint(instant("2026-11-18T00:00:00Z"), megawatt(0)),
    mwPoint(instant("2026-11-18T00:30:00Z"), megawatt(0)),
  ],
});

function flatAcceptance(id: number, at: string, from: string, to: string, mw: number) {
  return acceptance({
    id: acceptanceId(id),
    acceptedAt: instant(at),
    so: true,
    stor: false,
    rr: false,
    deemed: false,
    amended: false,
    profile: [
      mwPoint(instant(from), megawatt(mw)),
      mwPoint(instant(to), megawatt(mw)),
    ],
  });
}

describe("settlement clock", () => {
  it("places period 1 on the Europe/London midnight", () => {
    const july = settlementPeriod(settlementDay(settlementDate("2026-07-01"), 48), periodIndex(1));
    const november = settlementPeriod(settlementDay(settlementDate("2026-11-18"), 48), periodIndex(1));
    assert.equal(Date.parse(periodInterval(july).start), Date.parse("2026-06-30T23:00:00Z"));
    assert.equal(Date.parse(periodInterval(november).start), Date.parse("2026-11-18T00:00:00Z"));
    assert.equal(Date.parse(periodInterval(november).end), Date.parse("2026-11-18T00:30:00Z"));
  });

  it("refuses to integrate a clock-change day", () => {
    const shortDay = settlementDay(settlementDate("2026-03-29"), 46);
    const period = settlementPeriod(shortDay, periodIndex(1));
    const pn = publicPn({
      unit: elexonBmUnitId("E_TEST"),
      points: [mwPoint(instant("2026-03-29T00:00:00Z"), megawatt(0))],
    });
    assert.throws(() => settleBidVolume({ acceptances: [], publicPn: pn, period }));
  });
});

describe("settleBidVolume", () => {
  it("integrates a flat bid against a zero physical notification", () => {
    const [row] = settleBidVolume({
      acceptances: [flatAcceptance(1, "2026-11-18T00:00:00Z", "2026-11-18T00:00:00Z", "2026-11-18T00:30:00Z", -10)],
      publicPn: flatPn,
      period: period1,
    });
    assert.ok(row);
    assert.equal(row.volumeMwh, -5);
  });

  it("subtracts the previous acceptance before the physical notification", () => {
    const rows = settleBidVolume({
      acceptances: [
        flatAcceptance(2, "2026-11-18T00:10:00Z", "2026-11-18T00:00:00Z", "2026-11-18T00:30:00Z", -10),
        flatAcceptance(1, "2026-11-18T00:00:00Z", "2026-11-18T00:00:00Z", "2026-11-18T00:30:00Z", -4),
      ],
      publicPn: flatPn,
      period: period1,
    });
    const later = rows.find((row) => row.acceptanceId === 2);
    assert.equal(later?.volumeMwh, -3);
  });

  it("keeps a physical-notification kink instead of ramping through it", () => {
    const kinked = publicPn({
      unit: elexonBmUnitId("E_TEST"),
      points: [
        mwPoint(instant("2026-11-18T00:00:00Z"), megawatt(0)),
        mwPoint(instant("2026-11-18T00:30:00Z"), megawatt(0)),
        mwPoint(instant("2026-11-18T00:30:00Z"), megawatt(10)),
        mwPoint(instant("2026-11-18T01:00:00Z"), megawatt(10)),
      ],
    });
    const spanning = flatAcceptance(1, "2026-11-18T00:15:00Z", "2026-11-18T00:15:00Z", "2026-11-18T00:45:00Z", -2);
    const first = settleBidVolume({
      acceptances: [spanning],
      publicPn: kinked,
      period: period1,
    });
    const second = settleBidVolume({
      acceptances: [spanning],
      publicPn: kinked,
      period: settlementPeriod(day, periodIndex(2)),
    });
    assert.equal(first[0]?.volumeMwh, -0.5);
    assert.equal(second[0]?.volumeMwh, -3);
  });
});

describe("2026-11-18 fixture", () => {
  const fixturePath = fileURLToPath(new URL("../fixtures/2026-11-18.json", import.meta.url));
  const fixture = parseVolumeFixture(JSON.parse(readFileSync(fixturePath, "utf8")));

  it("matches every published BOAV bid row within 0.0001 MWh", () => {
    const ids = fixture.units.map((unit) => unit.elexonId);
    assert.deepEqual(ids, ["2__PFLEX002", "E_ARBRB-1", "V__PHABI010"]);
    let rows = 0;
    let worst = 0;
    for (const unit of fixture.units) {
      const byPeriod = new Map<number, typeof unit.published>();
      for (const published of unit.published) {
        const list = byPeriod.get(published.settlementPeriod) ?? [];
        list.push(published);
        byPeriod.set(published.settlementPeriod, list);
      }
      for (const [index, publishedRows] of byPeriod) {
        const computed = new Map(
          settleBidVolume({
            acceptances: unit.acceptances,
            publicPn: unit.publicPn,
            period: settlementPeriod(fixture.day, periodIndex(index)),
          }).map((row) => [row.acceptanceId, row.volumeMwh]),
        );
        for (const published of publishedRows) {
          const volume = computed.get(published.acceptanceId);
          assert.notEqual(volume, undefined);
          const gap = Math.abs((volume ?? 0) - published.volumeMwh);
          worst = Math.max(worst, gap);
          rows += 1;
        }
      }
    }
    assert.equal(rows, 121);
    assert.ok(worst < 0.0001);
  });

  it("finishes one pass over the fixture in under 100 ms", () => {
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
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 100, String(elapsed));
  });
});
