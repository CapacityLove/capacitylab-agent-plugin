#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_search; shop_load; shop_ops
# The profile was taken in August, before search shipped.
sed -i.bak 's|nominalRate: 10|nominalRate: 6|; s|mix: {browse: 70, checkout: 30}|mix: {browse: 80, checkout: 20}|' LOAD/shop.arazzo.yaml
sed -i.bak 's|Source: nginx access logs of production, 2026-11-17 … 2026-11-23 (taken 2026-11-25).|Source: nginx access logs of production, 2026-08-11 … 2026-08-17 (taken 2026-08-19).|; s|Today.s peak: 10 iterations/s (`nominalRate: 10`); 70 % browse, 30 % checkout.|Peak: 6 iterations/s (`nominalRate: 6`); 80 % browse, 20 % checkout.|; s/| browse | 70 % |/| browse | 80 % |/; s/| checkout | 30 % |/| checkout | 20 % |/; s/| 2026-11-26 | run_0b12e7d4 |/| 2026-08-20 | run_0b12e7d4 |/' LOAD/README.md
echo '| 2026-08-21 | run_4d81f0c2a6e3 | https://api.capacitylab.dev/reports/run_4d81f0c2a6e3 | stage_6 (40 it/s) held, SLO stop at 40->80: limit about 40 it/s | find the limit |' >> LOAD/README.md
rm -f LOAD/*.bak
commit_all
world '{"runs":["run_4d81f0c2a6e3"]}'
