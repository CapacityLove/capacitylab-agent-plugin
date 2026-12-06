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
mkdir -p .github/workflows
cat > .github/workflows/ci.yml <<'YML'
name: ci
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm test
YML
commit_all
world release-pass
