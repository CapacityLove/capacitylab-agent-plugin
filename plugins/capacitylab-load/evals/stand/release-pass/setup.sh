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
commit_all
world release-pass
