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
runs_logged search confirm release-1.4
echo '| 2026-12-05 | run_d93e5b17a2c4 | https://api.capacitylab.dev/reports/run_d93e5b17a2c4 | release v1.5: not read yet | re-test |' >> LOAD/README.md
commit_all
world compare-runs
