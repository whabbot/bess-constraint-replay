import type { ReactElement } from "react";
import type {
	ConstraintGroupName,
	Counterfactual3A,
	DayAheadConstraintHalfHour,
	PeriodIndex,
} from "../domain.ts";
import { formatGbp } from "./day.ts";

export type CounterfactualProps = {
	readonly group: ConstraintGroupName;
	readonly period: PeriodIndex;
	readonly result: Counterfactual3A;
	readonly dayAhead: DayAheadConstraintHalfHour | null;
};

export function Counterfactual(props: CounterfactualProps): ReactElement {
	const { group, period, result, dayAhead } = props;
	return (
		<section className="counterfactual">
			<h2>Rule 3A counterfactual</h2>
			{result.kind === "notApplied" ? (
				<p>notApplied</p>
			) : (
				<>
					<p>replayed</p>
					<p>
						Estimate observed {formatGbp(result.observedGbp)}. Estimate replayed {formatGbp(result.replayedGbp)}.
						Estimate delta {formatGbp(result.deltaGbp)}.
					</p>
				</>
			)}
			<p>
				Constraint group {group}, settlement period {period}. Source is the NESO Data Portal dataset
				day-ahead-constraint-flows-and-limits.
			</p>
			{dayAhead === null ? (
				<p>No NESO day-ahead constraint-flows-and-limits row for this half-hour.</p>
			) : (
				<>
					<p>These are day-ahead measurements. They are not a flag that the constraint is active.</p>
					<p>
						{dayAhead.group} at {dayAhead.at}. Day-ahead limit {dayAhead.limitMw} MW. Day-ahead flow {dayAhead.flowMw} MW.
					</p>
				</>
			)}
		</section>
	);
}
