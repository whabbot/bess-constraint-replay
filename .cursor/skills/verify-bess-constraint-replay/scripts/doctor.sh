#!/usr/bin/env bash
set -euo pipefail

EVIDENCE="${1:-}"
fail() {
	echo "doctor fail"
	echo "$1"
	exit 1
}

cd "$(dirname "$0")/../../../.."
name="$(node -e 'process.stdout.write(require("./package.json").name)')"
[[ "$name" == "bess-constraint-replay" ]] || fail "package name is $name"
echo "repo bess-constraint-replay"

node -e 'const major = Number(process.versions.node.split(".")[0]); if (major < 22) process.exit(1)' || fail "node is older than 22"
node --experimental-strip-types -e 'process.stdout.write("strip_types ok\n")' || fail "strip types failed"

for path in \
	fixtures/2026-11-18.json \
	fixtures/proxy/2026-11-18/reference.json \
	fixtures/proxy/2026-11-18/mdo.json \
	fixtures/proxy/2026-11-18/mdb.json \
	fixtures/proxy/2026-11-18/boalf.json
do
	[[ -f "$path" ]] || fail "missing $path"
done
echo "fixtures present"

command -v google-chrome >/dev/null || fail "google-chrome is not on PATH"
command -v setsid >/dev/null || fail "setsid is not on PATH"
echo "browser google-chrome"
echo "network_host https://data.elexon.co.uk"
echo "network_host https://api.neso.energy"
echo "iris_credentials not_used"

if [[ -z "$EVIDENCE" || ! -f "$EVIDENCE/server.pid" ]]; then
	echo "server not_started"
	echo "doctor pass"
	exit 0
fi

pid="$(cat "$EVIDENCE/server.pid")"
[[ -n "$pid" ]] || fail "server pid is empty"
kill -0 "$pid" || fail "server pid $pid is not alive"
echo "server_pid $pid"
echo "server_alive"

base="$(cat "$EVIDENCE/base-url.txt")"
html="$(curl -sf --max-time 120 "${base}/?date=2026-11-18&unit=E_ARBRB-1&group=SCOTEX")" || fail "day page did not answer"
[[ "$html" == *"Constraint-unit proxy"* ]] || fail "day page has no proxy banner"
echo "day_http 200"
echo "doctor pass"
