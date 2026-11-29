import type { ReactElement } from "react";
import { Counterfactual } from "./Counterfactual.tsx";
import { formatGbp, type DayScreen, type LoopStatus } from "./day.ts";

function loopLabel(loop: LoopStatus): string {
	switch (loop) {
		case "confirmed":
			return "confirmed";
		case "unconfirmed":
			return "unconfirmed";
		case "noLaterBid":
			return "no later system bid";
		default: {
			const never: never = loop;
			return never;
		}
	}
}

function estimateText(model: DayScreen): string {
	if (model.estimateTotalGbp === null) return "Estimate total not priced";
	const total = `Estimate total ${formatGbp(model.estimateTotalGbp)}`;
	if (model.unpricedBids === 0) return total;
	return `${total} from ${model.pricedBids} priced system bids`;
}

export function Timeline(props: { readonly model: DayScreen }): ReactElement {
	const { model } = props;
	return (
		<main>
			<p className="proxy-banner">
				Constraint-unit proxy. These units submitted MDO or MDB in Scotland and have a system bid on the
				selected day. This is not an official map from BM units to constraints. Every loop is unconfirmed.
				Every cost is an estimate.
			</p>
			<form method="get" action="/">
				<label>
					Settlement date
					<input name="date" type="date" defaultValue={model.date} />
				</label>
				<label>
					Proxy unit
					<select name="unit" defaultValue={model.unitId ?? ""}>
						{model.unitId === null ? <option value="">Choose a proxy unit</option> : null}
						{model.proxies.map((proxy) => (
							<option key={proxy.elexonId} value={proxy.elexonId}>
								{proxy.elexonId}
							</option>
						))}
					</select>
				</label>
				<label>
					Constraint group
					<input name="group" type="text" defaultValue={model.group} />
				</label>
				<label>
					Settlement period
					<input name="period" type="number" min={1} max={48} defaultValue={model.period} />
				</label>
				<script
					dangerouslySetInnerHTML={{
						__html:
							"document.currentScript.parentElement.addEventListener('change',function(){this.requestSubmit()})",
					}}
				/>
			</form>
			{model.unavailable === "unknownDate" ? (
				<p>This settlement date is not in the open fixture.</p>
			) : null}
			{model.unavailable === "notAProxy" ? <p>That unit is not a constraint-unit proxy.</p> : null}
			<p className="estimate">{estimateText(model)}</p>
			<Counterfactual
				group={model.group}
				period={model.period}
				result={model.rule3a}
				dayAhead={model.dayAhead}
			/>
			{model.unpricedBids > 0 ? (
				<p>{model.unpricedBids} system bids are not priced and are left out of this estimate.</p>
			) : null}
			{model.unavailable === "none" && model.unitId !== null ? (
				<section>
					<h1>
						{model.unitId} on {model.date}
					</h1>
					<p>Confirmed loops {model.confirmedLoops}. Every loop is unconfirmed.</p>
					<table>
						<thead>
							<tr>
								<th>Acceptance</th>
								<th>Period</th>
								<th>Published MWh</th>
								<th>Computed MWh</th>
								<th>Loop</th>
							</tr>
						</thead>
						<tbody>
							{model.rows.map((row) => (
								<tr key={`${row.acceptanceId}-${row.period}`}>
									<td>{row.acceptanceId}</td>
									<td>{row.period}</td>
									<td>{row.publishedText}</td>
									<td>{row.computedText}</td>
									<td>{loopLabel(row.loop)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			) : null}
		</main>
	);
}
