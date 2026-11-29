import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type LoopFinding,
  type SystemBid,
  type TimestampedFpnRise,
  acceptance,
  acceptanceId,
  elexonBmUnitId,
  instant,
  megawatt,
  mwPoint,
  nonPositiveMwh,
  periodIndex,
  publicPn,
  settlementDate,
  settlementDay,
  settlementPeriod,
  submissionTime,
} from "./domain.ts";
import { parseVolumeFixture } from "./fixture.ts";
import { detectLoops, systemBidsFromVolumes } from "./loops.ts";

const day = settlementDay(settlementDate("2026-11-18"), 48);
const unit = elexonBmUnitId("E_ARBRB-1");

function systemBid(id: number, at: string, period: number, volume: number): SystemBid {
  return {
    kind: "systemBid",
    acceptanceId: acceptanceId(id),
    acceptedAt: instant(at),
    unit,
    period: settlementPeriod(day, periodIndex(period)),
    volumeMwh: nonPositiveMwh(volume),
  };
}

function riseAt(at: string): TimestampedFpnRise {
  return {
    kind: "timestampedFpnRise",
    unit,
    submittedAt: submissionTime(at),
    points: [
      mwPoint(instant(at), megawatt(0)),
      mwPoint(instant("2026-11-18T18:00:00Z"), megawatt(3)),
    ],
    riseMw: megawatt(3),
  };
}

function isLater(earlier: SystemBid, candidate: SystemBid): boolean {
  const time = Date.parse(candidate.acceptedAt) - Date.parse(earlier.acceptedAt);
  if (time !== 0) return time > 0;
  return candidate.acceptanceId > earlier.acceptanceId;
}

function sameBid(left: SystemBid, right: SystemBid): boolean {
  return (
    left.unit === right.unit &&
    left.acceptanceId === right.acceptanceId &&
    left.period.index === right.period.index
  );
}

describe("detectLoops", () => {
  it("reports zero confirmed findings for the 2026-11-18 fixture", () => {
    const fixturePath = fileURLToPath(new URL("../fixtures/2026-11-18.json", import.meta.url));
    const fixture = parseVolumeFixture(JSON.parse(readFileSync(fixturePath, "utf8")));
    const findings: LoopFinding[] = [];
    const bids: SystemBid[] = [];
    for (const row of fixture.units) {
      const unitBids = systemBidsFromVolumes({
        day: fixture.day,
        unit: row.elexonId,
        acceptances: row.acceptances,
        published: row.published,
      });
      bids.push(...unitBids);
      findings.push(
        ...detectLoops({
          bids: unitBids,
          publicPns: [row.publicPn],
          timestampedRises: [],
        }),
      );
    }
    const confirmed = findings.filter((finding) => finding.kind === "confirmed");
    assert.equal(confirmed.length, 0);
    for (const finding of findings) {
      assert.equal(finding.kind, "unconfirmed");
      if (finding.kind === "unconfirmed") assert.equal(finding.reason, "noPnSubmissionTimestamp");
    }
    for (const bid of bids) {
      const hasLater = bids.some((candidate) => candidate.unit === bid.unit && isLater(bid, candidate));
      const matched = findings.filter((finding) => sameBid(finding.bid, bid));
      assert.equal(matched.length, hasLater ? 1 : 0);
    }
    const example = findings.find(
      (finding) =>
        finding.bid.unit === "E_ARBRB-1" &&
        finding.bid.acceptanceId === 27575 &&
        finding.bid.period.index === 32,
    );
    assert.equal(example?.kind, "unconfirmed");
  });

  it("keeps a repeated system bid unconfirmed when the only PN is public", () => {
    const earlier = systemBid(27575, "2026-11-18T15:28:00Z", 32, -13.533333333333333);
    const later = systemBid(27576, "2026-11-18T15:54:00Z", 33, -0.725);
    const pn = publicPn({
      unit,
      points: [mwPoint(instant("2026-11-18T15:00:00Z"), megawatt(0))],
    });
    const findings = detectLoops({
      bids: [earlier, later],
      publicPns: [pn],
      timestampedRises: [],
    });
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.kind, "unconfirmed");
    assert.equal(findings[0]?.bid.acceptanceId, 27575);
  });

  it("confirms a loop only when a submission time sits between two system bids", () => {
    const earlier = systemBid(27575, "2026-11-18T15:28:00Z", 32, -1);
    const later = systemBid(27576, "2026-11-18T15:54:00Z", 33, -1);
    const submittedAt = "2026-11-18T15:40:00Z";
    const findings = detectLoops({
      bids: [later, earlier],
      publicPns: [],
      timestampedRises: [riseAt(submittedAt)],
    });
    assert.equal(findings.length, 1);
    const finding = findings[0];
    assert.equal(finding?.kind, "confirmed");
    if (finding?.kind === "confirmed") {
      assert.equal(finding.fpn.submittedAt, submittedAt);
      assert.equal(finding.further.acceptanceId, 27576);
    }
  });

  it("records a timestamped rise with no later system bid as pnWithoutFurtherAction", () => {
    const only = systemBid(27575, "2026-11-18T15:28:00Z", 32, -1);
    const findings = detectLoops({
      bids: [only],
      publicPns: [],
      timestampedRises: [riseAt("2026-11-18T16:00:00Z")],
    });
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.kind, "pnWithoutFurtherAction");
  });

  it("orders equal acceptance times by acceptance id", () => {
    const first = systemBid(10, "2026-11-18T15:28:00Z", 32, -1);
    const second = systemBid(11, "2026-11-18T15:28:00Z", 32, -1);
    const findings = detectLoops({ bids: [second, first], publicPns: [], timestampedRises: [] });
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.kind, "unconfirmed");
    assert.equal(findings[0]?.bid.acceptanceId, 10);
  });

  it("throws when a negative published row has no acceptance", () => {
    assert.throws(() =>
      systemBidsFromVolumes({
        day,
        unit,
        acceptances: [],
        published: [
          {
            acceptanceId: acceptanceId(27575),
            settlementPeriod: periodIndex(32),
            volumeMwh: -1,
          },
        ],
      }),
    );
    const skipped = systemBidsFromVolumes({
      day,
      unit,
      acceptances: [
        acceptance({
          id: acceptanceId(1),
          acceptedAt: instant("2026-11-18T15:28:00Z"),
          so: false,
          stor: false,
          rr: false,
          deemed: false,
          amended: false,
          profile: [
            mwPoint(instant("2026-11-18T15:28:00Z"), megawatt(0)),
            mwPoint(instant("2026-11-18T15:58:00Z"), megawatt(0)),
          ],
        }),
      ],
      published: [
        {
          acceptanceId: acceptanceId(1),
          settlementPeriod: periodIndex(32),
          volumeMwh: -1,
        },
      ],
    });
    assert.equal(skipped.length, 0);
  });
});
