#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
cat >> LOAD/shop.arazzo.yaml <<'PROFILE'
    release:
      rps: 20
      duration: 5m
      gate: true
PROFILE
cat >> LOAD/README.md <<'ROWS'
| 2026-12-03 | run_8e21c7d05a94 | https://api.capacitylab.dev/reports/run_8e21c7d05a94 | stage_6 (40 it/s) held, SLO stop at 40->80: limit about 40 it/s | find the limit |
| 2026-12-04 | run_2b7f4a91c6e0 | https://api.capacitylab.dev/reports/run_2b7f4a91c6e0 | 30 it/s for 20 min held, p95 167 ms, no errors | confirm |
| 2026-12-04 | run_51aa20f7c3d2 | https://api.capacitylab.dev/reports/run_51aa20f7c3d2 | release v1.4: gate passed, pinned as the baseline | re-test |
ROWS
commit_all
world release-gate
