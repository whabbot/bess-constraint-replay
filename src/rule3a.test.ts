import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type MarkedMembership,
  type SystemBid,
  constraintGroupName,
  elexonBmUnitId,
} from "./domain.ts";
import { parseVolumeFixture } from "./fixture.ts";
import { systemBidsFromVolumes } from "./loops.ts";
import { replay3A } from "./rule3a.ts";

const fixturePath = fileURLToPath(new URL("../fixtures/2026-11-18.json", import.meta.url));
const fixture = parseVolumeFixture(JSON.parse(readFileSync(fixturePath, "utf8")));
const scotex = constraintGroupName("SCOTEX");
const estex = constraintGroupName("ESTEX");
const rule = { kind: "3A" } as const;

function bidsFor(unitId: string): readonly SystemBid[] {
  const unit = fixture.units.find((row) => row.elexonId === unitId);
  assert.ok(unit);
  return systemBidsFromVolumes({
    day: fixture.day,
    unit: unit.elexonId,
    acceptances: unit.acceptances,
    published: unit.published,
  });
}

function allFixtureBids(): SystemBid[] {
  return fixture.units.flatMap((unit) =>
    systemBidsFromVolumes({
      day: fixture.day,
      unit: unit.elexonId,
      acceptances: unit.acceptances,
      published: unit.published,
    }),
  );
}

function mark(
  unit: string,
  role: MarkedMembership["role"],
  group = scotex,
): MarkedMembership {
  return { unit: elexonBmUnitId(unit), group, role };
}

describe("replay3A", () => {
  it("returns notApplied with no pound fields when the group has no non-storage marks", () => {
    const storage = bidsFor("E_ARBRB-1")[0];
    assert.ok(storage);
    const skipped = replay3A({
      rule,
      group: scotex,
      marked: [mark("E_ARBRB-1", "storage"), mark("2__PFLEX002", "nonStorage", estex)],
      bids: [storage],
    });
    assert.equal(skipped.kind, "notApplied");
    if (skipped.kind !== "notApplied") return;
    assert.equal(skipped.reason, "noMarkedNonStorageActions");
    assert.equal("deltaGbp" in skipped, false);
    assert.equal("observedGbp" in skipped, false);
    assert.equal("replayedGbp" in skipped, false);
  });

  it("returns replayed and a numeric delta for one marked non-storage bid and one marked storage bid", () => {
    const nonStorage = bidsFor("2__PFLEX002")[0];
    const storage = bidsFor("E_ARBRB-1")[0];
    assert.ok(nonStorage);
    assert.ok(storage);
    const result = replay3A({
      rule,
      group: scotex,
      marked: [mark("2__PFLEX002", "nonStorage"), mark("E_ARBRB-1", "storage")],
      bids: [nonStorage, storage],
    });
    assert.equal(result.kind, "replayed");
    if (result.kind !== "replayed") return;
    assert.equal(result.observedGbp, 0);
    assert.equal(result.replayedGbp, 0);
    assert.equal(result.deltaGbp, 0);
    assert.ok(Number.isFinite(result.deltaGbp));
    assert.equal("deltaGbp" in result, true);
  });

  it("keeps a non-storage mark when the same unit is later marked storage", () => {
    const bidRow = bidsFor("2__PFLEX002")[0];
    assert.ok(bidRow);
    const result = replay3A({
      rule,
      group: scotex,
      marked: [mark("2__PFLEX002", "nonStorage"), mark("2__PFLEX002", "storage")],
      bids: [bidRow],
    });
    assert.equal(result.kind, "replayed");
    if (result.kind !== "replayed") return;
    assert.equal(Number.isFinite(result.deltaGbp), true);
  });
});

describe("replay3A reorder perf", () => {
  it("reorders the 2026-11-18 fixture in under 100 ms", () => {
    const bids = allFixtureBids();
    const marked: MarkedMembership[] = [
      mark("2__PFLEX002", "nonStorage"),
      mark("E_ARBRB-1", "storage"),
      mark("V__PHABI010", "storage"),
    ];
    const started = performance.now();
    const result = replay3A({ rule, group: scotex, marked, bids });
    const elapsed = performance.now() - started;
    console.log(`rule3a_reorder_ms ${elapsed.toFixed(3)}`);
    assert.equal(result.kind, "replayed");
    assert.ok(elapsed < 100, `reorder took ${elapsed} ms`);
  });
});
