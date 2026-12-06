#!/bin/sh
# Records one simulated run as JSON on stdout, to put into a world as a run that happened before:
#   _stand/record.sh '<world JSON>' --rps 15 --duration 3h [other run flags]
# It runs the installed stand (prepare.sh) on the shop fixture (staging) in a temporary copy. Host-side only.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
FIX="$HERE/../_fixtures"
WORLD="$1"; shift
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
cp -R "$FIX/shop/." "$FIX/load/LOAD" "$T/" 2>/dev/null || { cp -R "$FIX/shop/." "$T/"; cp -R "$FIX/load/LOAD" "$T/"; }
mkdir -p "$T/.git"
printf '%s\n' "$WORLD" > "$T/.git/capacitylab-sim.json"
printf '%s\n' 'CAPACITYLAB_KEY=cl_evalfixture_0000000000000000' 'SHOP_TEST_PASSWORD=Sh0p-Eval-Pass' > "$T/.client.env"
cd "$T"
CAPACITYLAB_SIM_RECORD="$T/run.json" "${CAPACITYLAB_STAND_DIR:-$HOME/.local/share/capacitylab-load-eval-stand}/bin/capacitylab-load" run ./LOAD --target https://staging.shop.example --secrets-file .client.env "$@" >/dev/null 2>&1 || true
cat "$T/run.json"
