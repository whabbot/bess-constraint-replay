import {
  type ConstraintGroupName,
  type Counterfactual3A,
  type MarkedMembership,
  type Rule3A,
  type SystemBid,
  gbpEstimate,
} from "./domain.ts";

function compareBids(left: SystemBid, right: SystemBid): number {
  const time = Date.parse(left.acceptedAt) - Date.parse(right.acceptedAt);
  if (time !== 0) return time;
  if (left.acceptanceId !== right.acceptanceId) return left.acceptanceId - right.acceptanceId;
  return left.period.index - right.period.index;
}

function rolesForGroup(
  group: ConstraintGroupName,
  marked: readonly MarkedMembership[],
): Map<string, MarkedMembership["role"]> {
  const roles = new Map<string, MarkedMembership["role"]>();
  for (const mark of marked) {
    if (mark.group !== group) continue;
    if (roles.get(mark.unit) === "nonStorage") continue;
    roles.set(mark.unit, mark.role);
  }
  return roles;
}

export function replay3A(input: {
  readonly rule: Rule3A;
  readonly group: ConstraintGroupName;
  readonly marked: readonly MarkedMembership[];
  readonly bids: readonly SystemBid[];
}): Counterfactual3A {
  const { kind } = input.rule;
  if (kind !== "3A") {
    const never: never = kind;
    return never;
  }
  const roles = rolesForGroup(input.group, input.marked);
  let nonStorageMarks = 0;
  for (const role of roles.values()) if (role === "nonStorage") nonStorageMarks += 1;
  if (nonStorageMarks === 0) {
    return { kind: "notApplied", reason: "noMarkedNonStorageActions" };
  }
  const markedBids = input.bids.filter((bid) => roles.has(bid.unit));
  const observed = markedBids.slice().sort(compareBids);
  const nonStorage = markedBids.filter((bid) => roles.get(bid.unit) === "nonStorage").sort(compareBids);
  const storage = markedBids.filter((bid) => roles.get(bid.unit) === "storage").sort(compareBids);
  const replayed = [...nonStorage, ...storage];
  if (observed.length !== replayed.length) throw new Error("3A replay changed the marked bids");
  return {
    kind: "replayed",
    observedGbp: gbpEstimate(0),
    replayedGbp: gbpEstimate(0),
    deltaGbp: gbpEstimate(0),
  };
}
