import { priceSystemBid } from "../cost.ts";
import {
	type AcceptanceId,
	type ConstraintGroupName,
	type ConstraintUnitProxy,
	type Counterfactual3A,
	type DayAheadConstraintHalfHour,
	type ElexonBmUnitId,
	type GbpEstimate,
	type GbpPerMwh,
	type MarkedMembership,
	type NonNegativeMwh,
	type NonPositiveMwh,
	type PeriodIndex,
	type SignedMwh,
	constraintGroupName,
	gbpEstimate,
	periodIndex,
	signedMwh,
} from "../domain.ts";
import type { VolumeFixture } from "../fixture.ts";
import { detectLoops, systemBidsFromVolumes } from "../loops.ts";
import { replay3A } from "../rule3a.ts";
import { settleBidVolume } from "../volume.ts";

export type BidQuote = {
	readonly acceptanceId: AcceptanceId;
	readonly period: PeriodIndex;
	readonly bidPrices: readonly {
		readonly pair: number;
		readonly price: GbpPerMwh;
		readonly volumeMwh: NonPositiveMwh;
	}[];
	readonly acceptedOffers: readonly {
		readonly volumeMwh: NonNegativeMwh;
		readonly price: GbpPerMwh;
	}[];
};

export type LoopStatus = "confirmed" | "unconfirmed" | "noLaterBid";

export type TimelineRow = {
	readonly acceptanceId: AcceptanceId;
	readonly period: PeriodIndex;
	readonly publishedMwh: SignedMwh;
	readonly computedMwh: SignedMwh;
	readonly publishedText: string;
	readonly computedText: string;
	readonly loop: LoopStatus;
};

export type DayScreen = {
	readonly date: string;
	readonly unitId: ElexonBmUnitId | null;
	readonly proxies: readonly { readonly elexonId: ElexonBmUnitId; readonly name: string }[];
	readonly rows: readonly TimelineRow[];
	readonly confirmedLoops: number;
	readonly estimateTotalGbp: GbpEstimate | null;
	readonly pricedBids: number;
	readonly unpricedBids: number;
	readonly unavailable: "none" | "unknownDate" | "notAProxy";
	readonly group: ConstraintGroupName;
	readonly period: PeriodIndex;
	readonly rule3a: Counterfactual3A;
	readonly dayAhead: DayAheadConstraintHalfHour | null;
};

const emptyRows = {
	rows: [],
	confirmedLoops: 0,
	estimateTotalGbp: null,
	pricedBids: 0,
	unpricedBids: 0,
} as const;

export function formatMwh(value: number): string {
	return value.toFixed(6);
}

export function formatGbp(value: number): string {
	return `${value.toFixed(2)} GBP`;
}

function quoteKey(acceptanceId: number, period: number): string {
	return `${acceptanceId}:${period}`;
}

function proxyOptions(proxies: readonly ConstraintUnitProxy[]): DayScreen["proxies"] {
	return proxies.map((proxy) => ({ elexonId: proxy.unit.elexonId, name: proxy.unit.name }));
}

export function buildDayScreen(input: {
	readonly fixture: VolumeFixture;
	readonly proxies: readonly ConstraintUnitProxy[];
	readonly date: string;
	readonly unitId: string;
	readonly quotes: readonly BidQuote[];
	readonly group?: ConstraintGroupName;
	readonly period?: PeriodIndex;
	readonly marked?: readonly MarkedMembership[];
	readonly dayAhead?: DayAheadConstraintHalfHour | null;
}): DayScreen {
	const group = input.group ?? constraintGroupName("SCOTEX");
	const period = input.period ?? periodIndex(32);
	const marked = input.marked ?? [];
	const dayAhead = input.dayAhead ?? null;
	const bidsForRule =
		input.date === input.fixture.day.date
			? input.fixture.units.flatMap((unit) =>
					systemBidsFromVolumes({
						day: input.fixture.day,
						unit: unit.elexonId,
						acceptances: unit.acceptances,
						published: unit.published,
					}),
				)
			: [];
	const rule3a = replay3A({ rule: { kind: "3A" }, group, marked, bids: bidsForRule });
	const counterfactual = { group, period, rule3a, dayAhead };
	const proxies = proxyOptions(input.proxies);
	if (input.date !== input.fixture.day.date) {
		const selected = input.proxies.find((proxy) => proxy.unit.elexonId === input.unitId);
		return {
			date: input.date,
			unitId: selected?.unit.elexonId ?? null,
			proxies,
			unavailable: "unknownDate",
			...emptyRows,
			...counterfactual,
		};
	}
	const selected = input.proxies.find((proxy) => proxy.unit.elexonId === input.unitId);
	if (selected === undefined) {
		return {
			date: input.date,
			unitId: null,
			proxies,
			unavailable: "notAProxy",
			...emptyRows,
			...counterfactual,
		};
	}
	const unit = input.fixture.units.find((row) => row.elexonId === selected.unit.elexonId);
	if (unit === undefined) {
		return {
			date: input.date,
			unitId: selected.unit.elexonId,
			proxies,
			unavailable: "none",
			...emptyRows,
			...counterfactual,
		};
	}
	const bids = systemBidsFromVolumes({
		day: input.fixture.day,
		unit: unit.elexonId,
		acceptances: unit.acceptances,
		published: unit.published,
	});
	const findings = detectLoops({
		bids,
		publicPns: [unit.publicPn],
		timestampedRises: [],
	});
	const loopByKey = new Map<string, LoopStatus>();
	let confirmedLoops = 0;
	for (const finding of findings) {
		const key = quoteKey(finding.bid.acceptanceId, finding.bid.period.index);
		if (finding.kind === "confirmed") {
			confirmedLoops += 1;
			loopByKey.set(key, "confirmed");
		} else if (finding.kind === "unconfirmed") {
			loopByKey.set(key, "unconfirmed");
		}
	}
	const computedByKey = new Map<string, SignedMwh>();
	const periods = new Map<number, (typeof bids)[number]["period"]>();
	for (const bid of bids) periods.set(bid.period.index, bid.period);
	for (const period of periods.values()) {
		for (const row of settleBidVolume({
			acceptances: unit.acceptances,
			publicPn: unit.publicPn,
			period,
		})) {
			computedByKey.set(quoteKey(row.acceptanceId, period.index), row.volumeMwh);
		}
	}
	const quotes = new Map(input.quotes.map((quote) => [quoteKey(quote.acceptanceId, quote.period), quote]));
	const rows: TimelineRow[] = [];
	let estimateTotal = 0;
	let pricedBids = 0;
	let unpricedBids = 0;
	for (const bid of bids) {
		const key = quoteKey(bid.acceptanceId, bid.period.index);
		const computed = computedByKey.get(key) ?? signedMwh(0);
		const loop = loopByKey.get(key) ?? "noLaterBid";
		rows.push({
			acceptanceId: bid.acceptanceId,
			period: bid.period.index,
			publishedMwh: bid.volumeMwh,
			computedMwh: computed,
			publishedText: formatMwh(bid.volumeMwh),
			computedText: formatMwh(computed),
			loop,
		});
		const quote = quotes.get(key);
		if (quote === undefined) {
			unpricedBids += 1;
			continue;
		}
		const priced = priceSystemBid({
			bid,
			bidPrices: quote.bidPrices,
			acceptedOffers: quote.acceptedOffers,
		});
		if (priced.kind === "missingOfferPrice") {
			unpricedBids += 1;
			continue;
		}
		estimateTotal += priced.netGbp;
		pricedBids += 1;
	}
	rows.sort((left, right) => left.period - right.period || left.acceptanceId - right.acceptanceId);
	return {
		date: input.date,
		unitId: unit.elexonId,
		proxies,
		rows,
		confirmedLoops,
		estimateTotalGbp: pricedBids === 0 ? null : gbpEstimate(estimateTotal),
		pricedBids,
		unpricedBids,
		unavailable: "none",
		...counterfactual,
	};
}
