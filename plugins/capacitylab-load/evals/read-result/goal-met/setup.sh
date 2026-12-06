#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
# The staircase tops out at 3x today's nominalRate (10 -> 30), the question this run answers.
sed -i.bak 's/stages: "10:10s,10:60s,20:10s,20:60s,40:10s,40:60s,80:10s,80:60s"/stages: "10:10s,10:60s,20:10s,20:60s,30:10s,30:60s"/' LOAD/shop.arazzo.yaml && rm LOAD/shop.arazzo.yaml.bak
commit_all
run_output goal-met
