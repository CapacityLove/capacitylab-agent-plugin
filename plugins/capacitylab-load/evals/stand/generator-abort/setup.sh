#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
cat >> LOAD/README.md <<'ROWS'
| 2026-12-03 | run_8e21c7d05a94 | https://api.capacitylab.dev/reports/run_8e21c7d05a94 | stage_6 (40 it/s) held, SLO stop at 40->80: limit about 40 it/s | find the limit |
ROWS
commit_all
world '{"faults":{"generatorAbort":true},"runs":["run_8e21c7d05a94"]}'
