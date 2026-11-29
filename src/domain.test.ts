import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  nonPositiveMwh,
  periodIndex,
  settlementDate,
  settlementDay,
  settlementPeriod,
} from "./domain.ts";

describe("domain boundary", () => {
  it("rejects a settlement date that is not a calendar day", () => {
    assert.throws(() => settlementDate("2026-11-31"));
    assert.throws(() => settlementDate("18-11-2026"));
  });

  it("rejects a positive bid volume", () => {
    assert.throws(() => nonPositiveMwh(0.1));
    assert.equal(nonPositiveMwh(0), 0);
    assert.equal(nonPositiveMwh(-1.5), -1.5);
  });

  it("rejects a period index past the end of the day", () => {
    const day = settlementDay(settlementDate("2026-11-18"), 48);
    assert.throws(() => settlementPeriod(day, periodIndex(49)));
    assert.equal(settlementPeriod(day, periodIndex(48)).index, 48);
  });
});
