#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load; runs_logged search
echo '| 2026-12-05 | run_5a0c2e9f81b7 | https://api.capacitylab.dev/reports/run_5a0c2e9f81b7 | cut short by the generator after 37 s (k6 exit 107), 19 of 20 credits refunded; feedback fb_7c21d0e4a913 sent | confirm (not done) |' >> LOAD/README.md
commit_all
world feedback-reply
