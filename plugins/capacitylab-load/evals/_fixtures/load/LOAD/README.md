---
capacitylab: "load-folder/1"
application: "staging.shop.example"
arazzo: "shop.arazzo.yaml"
openapi:
  kind: "path"
  path: "../openapi.yaml"
data:
  products: "data/products.csv"
  users: "data/users.csv"
secrets:
  - SHOP_TEST_PASSWORD
---

# Load testing: Shop on staging

Target: https://staging.shop.example (staging; production is not tested).
Run with `--secrets-file .client.env` (`CAPACITYLAB_KEY` and `SHOP_TEST_PASSWORD`, ignored by git).

## Load profile

Source: nginx access logs of production, 2026-11-17 … 2026-11-23 (taken 2026-11-25).
Today's peak: 10 iterations/s (`nominalRate: 10`); 70 % browse, 30 % checkout.

| Workflow | Share | What it does | Writes |
|---|---|---|---|
| browse | 70 % | list products of a category, open a product | nothing |
| checkout | 30 % | log in, add a product to the cart, place an order | a cart item and an order (payments go to the staging stub) |

SLO: see the `stop` block of the `search` profile.

## Runs

| Date | Run | Report | Verdict | Program step |
|---|---|---|---|---|
| 2026-11-26 | run_0b12e7d4 | https://api.capacitylab.dev/reports/run_0b12e7d4 | every workflow passed | smoke |
