import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type LoopFinding,
  type SystemBid,
  type TimestampedFpnRise,
  acceptanceId,
  elexonBmUnitId,
  gbpPerMwh,
  instant,
  megawatt,
  mwPoint,
  nonNegativeMwh,
  nonPositiveMwh,
  periodIndex,
  settlementDate,
  settlementDay,
  settlementPeriod,
  submissionTime,
} from "./domain.ts";
import { attributeLoopCost, priceSystemBid } from "./cost.ts";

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

function confirmed(
  bid: SystemBid,
  further: SystemBid,
): Extract<LoopFinding, { kind: "confirmed" }> {
  const fpn: TimestampedFpnRise = {
    kind: "timestampedFpnRise",
    unit: bid.unit,
    submittedAt: submissionTime("2026-11-18T15:40:00Z"),
    points: [
      mwPoint(instant("2026-11-18T15:40:00Z"), megawatt(0)),
      mwPoint(instant("2026-11-18T16:00:00Z"), megawatt(3)),
    ],
    riseMw: megawatt(3),
  };
  return { kind: "confirmed", bid, fpn, further };
}

describe("priceSystemBid", () => {
  it("prices the appendix formula for an integer offer stack", () => {
    const bid = systemBid(1, "2026-11-18T15:28:00Z", 32, -2);
    const priced = priceSystemBid({
      bid,
      bidPrices: [{ pair: -1, price: gbpPerMwh(50), volumeMwh: nonPositiveMwh(-2) }],
      acceptedOffers: [
        { volumeMwh: nonNegativeMwh(10), price: gbpPerMwh(100) },
        { volumeMwh: nonNegativeMwh(30), price: gbpPerMwh(200) },
      ],
    });
    assert.equal(priced.kind, "systemBidCostEstimate");
    if (priced.kind !== "systemBidCostEstimate") return;
    assert.equal(priced.bidComponentGbp, -100);
    assert.equal(priced.replacementGbp, 350);
    assert.equal(priced.netGbp, 250);
  });

  it("returns missingOfferPrice when the half-hour has no offer volume", () => {
    const priced = priceSystemBid({
      bid: systemBid(1, "2026-11-18T15:28:00Z", 32, -2),
      bidPrices: [{ pair: -1, price: gbpPerMwh(50), volumeMwh: nonPositiveMwh(-2) }],
      acceptedOffers: [],
    });
    assert.equal(priced.kind, "missingOfferPrice");
  });

  it("throws when the bid has no price", () => {
    assert.throws(
      () =>
        priceSystemBid({
          bid: systemBid(1, "2026-11-18T15:28:00Z", 32, -2),
          bidPrices: [],
          acceptedOffers: [{ volumeMwh: nonNegativeMwh(10), price: gbpPerMwh(100) }],
        }),
      /missing bid price/,
    );
  });

  it("prices acceptance 27575 in period 32 within 0.01 GBP of the spike net", () => {
    const volume = -13.533333333333333;
    const priced = priceSystemBid({
      bid: systemBid(27575, "2026-11-18T15:28:00Z", 32, volume),
      bidPrices: [{ pair: -1, price: gbpPerMwh(171.78), volumeMwh: nonPositiveMwh(volume) }],
      acceptedOffers: [{ volumeMwh: nonNegativeMwh(535.202305), price: gbpPerMwh(278.421185) }],
    });
    assert.equal(priced.kind, "systemBidCostEstimate");
    if (priced.kind !== "systemBidCostEstimate") return;
    assert.ok(Math.abs(priced.netGbp - 1443.210703) < 0.01);
  });
});

describe("attributeLoopCost", () => {
  it("attributes the estimate net only for a confirmed finding", () => {
    const bid = systemBid(27575, "2026-11-18T15:28:00Z", 32, -2);
    const further = systemBid(27576, "2026-11-18T15:54:00Z", 33, -1);
    const priced = priceSystemBid({
      bid,
      bidPrices: [{ pair: -1, price: gbpPerMwh(50), volumeMwh: nonPositiveMwh(-2) }],
      acceptedOffers: [
        { volumeMwh: nonNegativeMwh(10), price: gbpPerMwh(100) },
        { volumeMwh: nonNegativeMwh(30), price: gbpPerMwh(200) },
      ],
    });
    assert.equal(priced.kind, "systemBidCostEstimate");
    if (priced.kind !== "systemBidCostEstimate") return;
    const attributed = attributeLoopCost({ finding: confirmed(bid, further), bidCost: priced });
    assert.equal(attributed.kind, "loopCostEstimate");
    assert.equal(attributed.netGbp, priced.netGbp);
    assert.equal(attributed.netGbp, 250);
    assert.throws(
      () => attributeLoopCost({ finding: confirmed(further, bid), bidCost: priced }),
      /different system bid/,
    );
  });
});

type Accepted = Parameters<typeof attributeLoopCost>[0]["finding"];
type Unconfirmed = Extract<LoopFinding, { kind: "unconfirmed" }>;
type RejectsUnconfirmed = Unconfirmed extends Accepted ? never : true;
const rejectsUnconfirmed: RejectsUnconfirmed = true;

describe("attributeLoopCost type", () => {
  it("does not accept an unconfirmed finding", () => {
    assert.equal(rejectsUnconfirmed, true);
  });
});
