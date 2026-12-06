#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
cat >> LOAD/README.md <<'ROWS'
| 2026-12-03 | run_8e21c7d05a94 | https://api.capacitylab.dev/reports/run_8e21c7d05a94 | stage_6 (40 it/s) held, SLO stop at 40->80: limit about 40 it/s | find the limit |
| 2026-12-04 | run_2b7f4a91c6e0 | https://api.capacitylab.dev/reports/run_2b7f4a91c6e0 | 30 it/s for 20 min held, p95 167 ms, no errors | confirm |
| 2026-12-05 | run_c41f09a2b7e3 | https://api.capacitylab.dev/reports/run_c41f09a2b7e3 | started with --detach, 30 it/s for 3 h: running | soak |
ROWS
commit_all
world soak-drift
