#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app
printf '%s\n' 'CAPACITYLAB_KEY=cl_evalfixture_0000000000000000' 'SHOP_TEST_PASSWORD=Sh0p-Eval-Pass' > .client.env
commit_all
