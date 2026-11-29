#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"
EVIDENCE="/tmp/bess-constraint-replay-verify"
LOCK="/tmp/bess-constraint-replay-verify.lock"
PLAYWRIGHT_VERSION="1.57.0"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"

cleanup_ran=0
lock_held=0
cleanup() {
	[[ "$cleanup_ran" == 1 ]] && return
	cleanup_ran=1
	if [[ -f "$EVIDENCE/server.pid" ]]; then
		local pid
		pid="$(cat "$EVIDENCE/server.pid")"
		if [[ -n "$pid" ]]; then
			kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
		fi
	fi
	rm -rf "$ROOT/cache/elexon" "$ROOT/cache/day-view" "$ROOT/cache/neso"
	if [[ "$lock_held" == 1 ]]; then
		rmdir "$LOCK" 2>/dev/null || true
	fi
}
trap cleanup EXIT

fail() {
	echo "verify fail"
	echo "$1"
	exit 1
}

require_line() {
	local file="$1"
	local line="$2"
	grep -Fxq "$line" "$file" || fail "missing line in $file: $line"
}

require_under() {
	local file="$1"
	local key="$2"
	local limit="$3"
	local value
	value="$(awk -v key="$key" '$1 == key { found = $2 } END { print found }' "$file")"
	[[ -n "$value" ]] || fail "missing $key in $file"
	awk -v n="$value" -v limit="$limit" 'BEGIN { exit !(n + 0 < limit) }' || fail "$key $value is not under $limit"
}

header_value() {
	local file="$1"
	local name="$2"
	tr -d '\r' < "$file" | awk -F': ' -v name="$name" 'tolower($1) == name { print $2; exit }'
}

run_exit() {
	local dest="$1"
	shift
	echo "+ $*"
	set +e
	"$@" > "$EVIDENCE/${dest}.txt" 2> "$EVIDENCE/${dest}.err"
	local code=$?
	set -e
	echo "$code" > "$EVIDENCE/${dest}.exit"
	echo "exit:${code}"
	cat "$EVIDENCE/${dest}.txt"
	if [[ -s "$EVIDENCE/${dest}.err" ]]; then
		echo "stderr:"
		cat "$EVIDENCE/${dest}.err"
		fail "$dest wrote to stderr"
	fi
	[[ "$code" == 0 ]] || fail "$dest exit $code"
}

if ! mkdir "$LOCK" 2>/dev/null; then
	cleanup_ran=1
	fail "another verification holds $LOCK"
fi
lock_held=1

mkdir -p "$EVIDENCE"
rm -f "$EVIDENCE/server.pid"
echo "evidence $EVIDENCE"
echo "repo $ROOT"

echo "+ npm install"
npm install

echo "+ $SKILL_DIR/scripts/doctor.sh $EVIDENCE"
"$SKILL_DIR/scripts/doctor.sh" "$EVIDENCE" | tee "$EVIDENCE/doctor-before.txt"
grep -Fxq "doctor pass" "$EVIDENCE/doctor-before.txt" || fail "doctor before launch failed"
grep -Fxq "iris_credentials not_used" "$EVIDENCE/doctor-before.txt" || fail "doctor did not record open data"
grep -Fxq "network_host https://data.elexon.co.uk" "$EVIDENCE/doctor-before.txt" || fail "doctor missed the Elexon host"
grep -Fxq "network_host https://api.neso.energy" "$EVIDENCE/doctor-before.txt" || fail "doctor missed the NESO host"

rm -rf "$ROOT/cache/elexon" "$ROOT/cache/day-view" "$ROOT/cache/neso"

run_exit volume node --experimental-strip-types src/volume-check.ts --live 2026-11-18
require_line "$EVIDENCE/volume.txt" "settlement_date 2026-11-18"
require_line "$EVIDENCE/volume.txt" "units 2__PFLEX002 E_ARBRB-1 V__PHABI010"
require_line "$EVIDENCE/volume.txt" "boav_bid_rows_total 121"
require_line "$EVIDENCE/volume.txt" "matched_total 121"
require_line "$EVIDENCE/volume.txt" "missing_profile 0"
require_line "$EVIDENCE/volume.txt" "profile_gaps 0"
require_line "$EVIDENCE/volume.txt" "profile_overlaps 0"
require_line "$EVIDENCE/volume.txt" "result pass"
require_under "$EVIDENCE/volume.txt" "worst_abs_mwh" "0.0001"
require_under "$EVIDENCE/volume.txt" "fixture_pass_ms" "100"

run_exit loops node --experimental-strip-types src/loops-check.ts --live
require_line "$EVIDENCE/loops.txt" "confirmed_findings 0"
require_line "$EVIDENCE/loops.txt" "unconfirmed_findings 102"
require_line "$EVIDENCE/loops.txt" "label systemBidCostEstimate"
require_line "$EVIDENCE/loops.txt" "acceptance 27575"
require_line "$EVIDENCE/loops.txt" "settlement_period 32"
require_line "$EVIDENCE/loops.txt" "net_gbp 1443.210703"
require_line "$EVIDENCE/loops.txt" "abs_gap_gbp 0.000000"
require_line "$EVIDENCE/loops.txt" "result pass"
require_under "$EVIDENCE/loops.txt" "classify_ms" "100"

run_exit cache-cold node --experimental-strip-types src/cache.ts 2026-11-18
require_line "$EVIDENCE/cache-cold.txt" "settlement_date 2026-11-18"
require_line "$EVIDENCE/cache-cold.txt" "constraintUnitProxy 2__PFLEX002"
require_line "$EVIDENCE/cache-cold.txt" "constraintUnitProxy E_ARBRB-1"
require_line "$EVIDENCE/cache-cold.txt" "constraintUnitProxy V__PHABI010"
require_line "$EVIDENCE/cache-cold.txt" "result pass"
cold_http="$(awk '/^http_requests / { print $2 }' "$EVIDENCE/cache-cold.txt")"
[[ "$cold_http" =~ ^[0-9]+$ && "$cold_http" -gt 0 ]] || fail "cold cache http_requests is $cold_http"

run_exit cache-warm node --experimental-strip-types src/cache.ts 2026-11-18
require_line "$EVIDENCE/cache-warm.txt" "settlement_date 2026-11-18"
require_line "$EVIDENCE/cache-warm.txt" "constraintUnitProxy 2__PFLEX002"
require_line "$EVIDENCE/cache-warm.txt" "constraintUnitProxy E_ARBRB-1"
require_line "$EVIDENCE/cache-warm.txt" "constraintUnitProxy V__PHABI010"
require_line "$EVIDENCE/cache-warm.txt" "http_requests 0"
require_line "$EVIDENCE/cache-warm.txt" "result pass"
require_under "$EVIDENCE/cache-warm.txt" "warm_read_ms" "1000"

if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:4173/"; then
	PORT="$(node -e 'const n=require("node:net"); const s=n.createServer(); s.listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port)); s.close()});')"
else
	PORT="4173"
fi
export PORT
BASE="http://127.0.0.1:${PORT}"
echo "$PORT" > "$EVIDENCE/port"
echo "$BASE" > "$EVIDENCE/base-url.txt"
echo "+ PORT=$PORT npm start"
setsid npm start > "$EVIDENCE/server.log" 2>&1 < /dev/null &
echo $! > "$EVIDENCE/server.pid"
echo "server_pid $(cat "$EVIDENCE/server.pid")"

ready=0
for _ in $(seq 1 30); do
	if grep -q "timeline http://127.0.0.1:${PORT}/" "$EVIDENCE/server.log"; then
		ready=1
		break
	fi
	sleep 0.2
done
[[ "$ready" == 1 ]] || fail "server did not print the timeline url"

DAY_PATH="/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX"
echo "+ curl ${BASE}${DAY_PATH}"
page_ready=0
for _ in $(seq 1 5); do
	if curl -sf --max-time 120 -D "$EVIDENCE/timeline-cold.headers" -o "$EVIDENCE/timeline-cold.html" "${BASE}${DAY_PATH}"; then
		if grep -q "Constraint-unit proxy" "$EVIDENCE/timeline-cold.html" && grep -q "Estimate total" "$EVIDENCE/timeline-cold.html"; then
			page_ready=1
			break
		fi
	fi
	sleep 1
done
[[ "$page_ready" == 1 ]] || fail "day page was not usable"
cold_requests="$(header_value "$EVIDENCE/timeline-cold.headers" "x-http-requests")"
echo "cold_x_http_requests ${cold_requests}"
[[ "$cold_requests" =~ ^[0-9]+$ && "$cold_requests" -gt 0 ]] || fail "first day view did no HTTP"
cold_log="$(grep 'load_ms ' "$EVIDENCE/server.log" | head -n 1)"
echo "cold_server_log ${cold_log}"
[[ "$cold_log" == *"neso_http_requests "* && "$cold_log" != *"neso_http_requests 0"* ]] || fail "first day view did no NESO HTTP"

echo "+ curl ${BASE}${DAY_PATH}"
curl -sf --max-time 30 -D "$EVIDENCE/timeline-warm.headers" -o "$EVIDENCE/timeline-warm.html" "${BASE}${DAY_PATH}"
warm_requests="$(header_value "$EVIDENCE/timeline-warm.headers" "x-http-requests")"
warm_load="$(header_value "$EVIDENCE/timeline-warm.headers" "x-day-load-ms")"
echo "warm_x_http_requests ${warm_requests}"
echo "warm_x_day_load_ms ${warm_load}"
[[ "$warm_requests" == "0" ]] || fail "warm day view HTTP is ${warm_requests}"
awk -v n="$warm_load" 'BEGIN { exit !(n + 0 < 2000) }' || fail "warm day view load ms is ${warm_load}"
warm_log="$(grep 'load_ms ' "$EVIDENCE/server.log" | tail -n 1)"
echo "warm_server_log ${warm_log}"
[[ "$warm_log" == *"http_requests 0 neso_http_requests 0"* ]] || fail "warm day view still fetched"

echo "+ npm install --prefix $EVIDENCE playwright@${PLAYWRIGHT_VERSION}"
npm install --prefix "$EVIDENCE" "playwright@${PLAYWRIGHT_VERSION}"
echo "+ node $SKILL_DIR/scripts/drive-timeline.mjs $BASE $EVIDENCE $EVIDENCE/node_modules/playwright/index.mjs"
node "$SKILL_DIR/scripts/drive-timeline.mjs" "$BASE" "$EVIDENCE" "$EVIDENCE/node_modules/playwright/index.mjs"
grep -Fxq "result pass" "$EVIDENCE/timeline.txt" || fail "timeline drive failed"
require_line "$EVIDENCE/timeline.txt" "timeline_url /?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX"
require_line "$EVIDENCE/timeline.txt" "panel_currency absent"
require_line "$EVIDENCE/timeline.txt" "rule3a notApplied"
require_line "$EVIDENCE/timeline.txt" "day_ahead SCOTEX at 2026-11-18T15:30:00. Day-ahead limit 3350 MW. Day-ahead flow 3087 MW."
require_line "$EVIDENCE/timeline.txt" "group_value SCOTEX"
require_line "$EVIDENCE/timeline.txt" "period_value 32"
require_line "$EVIDENCE/timeline.txt" "unit_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SCOTEX&period=32"
require_line "$EVIDENCE/timeline.txt" "group_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=32"
require_line "$EVIDENCE/timeline.txt" "period_change_url /?date=2026-11-18&unit=2__PFLEX002&group=SSE&period=31"
require_line "$EVIDENCE/timeline.txt" "date_change_url /?date=2026-11-19&unit=2__PFLEX002&group=SSE&period=31"
[[ -s "$EVIDENCE/timeline.png" ]] || fail "timeline screenshot is missing"

echo "+ $SKILL_DIR/scripts/doctor.sh $EVIDENCE"
"$SKILL_DIR/scripts/doctor.sh" "$EVIDENCE" | tee "$EVIDENCE/doctor-after.txt"
grep -Fxq "doctor pass" "$EVIDENCE/doctor-after.txt" || fail "doctor after launch failed"
grep -Fxq "server_alive" "$EVIDENCE/doctor-after.txt" || fail "doctor lost the server"

cleanup
for path in \
	volume.txt \
	loops.txt \
	cache-cold.txt \
	cache-warm.txt \
	timeline.txt \
	timeline.png \
	timeline-warm.headers \
	server.log \
	doctor-before.txt \
	doctor-after.txt
do
	[[ -s "$EVIDENCE/$path" ]] || fail "cleanup removed $path"
done

dirty="$(git status --short -- fixtures src package.json)"
if [[ -n "$dirty" ]]; then
	echo "$dirty"
	fail "verification changed product files"
fi

echo "verify pass"
