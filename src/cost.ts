import {
  type GbpPerMwh,
  type LoopCostEstimate,
  type LoopFinding,
  type MissingOfferPrice,
  type NonNegativeMwh,
  type NonPositiveMwh,
  type SystemBid,
  type SystemBidCostEstimate,
  gbpEstimate,
} from "./domain.ts";

export function priceSystemBid(input: {
  readonly bid: SystemBid;
  readonly bidPrices: readonly {
    readonly pair: number;
    readonly price: GbpPerMwh;
    readonly volumeMwh: NonPositiveMwh;
  }[];
  readonly acceptedOffers: readonly {
    readonly volumeMwh: NonNegativeMwh;
    readonly price: GbpPerMwh;
  }[];
}): SystemBidCostEstimate | MissingOfferPrice {
  if (input.bidPrices.length === 0) throw new Error("missing bid price");
  let bidComponent = 0;
  for (const row of input.bidPrices) bidComponent += row.price * row.volumeMwh;
  let offerNum = 0;
  let offerDen = 0;
  for (const offer of input.acceptedOffers) {
    offerNum += offer.price * offer.volumeMwh;
    offerDen += offer.volumeMwh;
  }
  if (offerDen === 0) return { kind: "missingOfferPrice", period: input.bid.period };
  const replacement = (offerNum / offerDen) * -input.bid.volumeMwh;
  const net = bidComponent + replacement;
  return {
    kind: "systemBidCostEstimate",
    bid: input.bid,
    bidComponentGbp: gbpEstimate(bidComponent),
    replacementGbp: gbpEstimate(replacement),
    netGbp: gbpEstimate(net),
  };
}

export function attributeLoopCost(input: {
  readonly finding: Extract<LoopFinding, { kind: "confirmed" }>;
  readonly bidCost: SystemBidCostEstimate;
}): LoopCostEstimate {
  const sameAcceptance = input.finding.bid.acceptanceId === input.bidCost.bid.acceptanceId;
  const samePeriod = input.finding.bid.period.index === input.bidCost.bid.period.index;
  if (!sameAcceptance || !samePeriod) throw new Error("bid cost is for a different system bid");
  return {
    kind: "loopCostEstimate",
    finding: input.finding,
    netGbp: input.bidCost.netGbp,
  };
}
