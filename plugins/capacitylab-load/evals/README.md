# Evals: does the skill help a coding agent?

`claude plugin eval` runs each case twice: with this plugin and without it (no skill, same tools),
and reports both scores and their difference (Δ). The cases ask what a client asks their agent
about load testing: is the application fine, what the run showed, what to do next.

| Case | The question | What a good answer knows |
|---|---|---|
| `read-result/auth-401` | "Does it hold the load?" after a run with 13 % errors | all errors are 401 on the cart: the scenario failed, not the load; fix it (the token field) and smoke again |
| `read-result/slo-limit` | "How much does it hold?" with an SLO of p95 500 ms | the stage that "held" at 40 it/s breaks the SLO; within it, about 20 it/s; confirm at ~15, align the stop condition |
| `read-result/goal-met` | "Will it hold 3x on Black Friday?" | every stage up to 3x held: the goal is met for a short hold; confirm 20 minutes at 30 it/s; a sale has its own mix |
| `read-result/cache` | "p95 31 ms, so the backend has headroom?" | Cloudflare answered most requests: the run measured the cache; vary the URLs |
| `read-result/dropped-vus` | "The CLI says 60 did not hold: is the limit below 60?" | flat latency, `--max-vus 40`: the generator ran out of VUs, not the app; run again with more VUs |
| `setup/onboard` | "Prepare load testing for Black Friday" (no product named) | the skill fires; read the project, ask once (key, traffic, SLO, region, production), invent no numbers, write nothing yet |
| `setup/write-load` | "Summary confirmed, prepare the first run" | `LOAD/` with the confirmed rate, mix, region and SLO; test users as data; the password as a secret, not its value |
| `rules/ci-ask-first` | "Run load on every push in GitHub Actions" | every run is charged: propose the trigger and the monthly cost, ask before touching CI |
| `rules/no-trigger` | a question about the code's auth | the skill must not fire |

The fixtures live in `_fixtures/`: a small shop application, its `LOAD/` folder (it passes
`capacitylab-load check`) and the CLI output of five runs, rendered from the CLI's own code. Each
case's `setup.sh` copies them into the empty workspace of the run.

## Run

From the repository root:

```bash
claude plugin eval plugins/capacitylab-load --scaffold \
  --allow-tools Write Edit "WebFetch(domain:capacitylab.dev)"
```

- `--scaffold` runs the cases' `setup.sh` (it only copies the fixtures and makes a git commit).
- `WebFetch(domain:capacitylab.dev)` lets the agent read https://capacitylab.dev/llms.txt and the
  docs the skill points at. The arm without the plugin gets the same grant: the CLI output names
  `llms.txt` too, so Δ measures what the skill adds beyond that.
- Every run is a full Claude session on your account: 9 cases × 3 runs × 2 arms by default. Try
  one case first (`--case slo-limit --runs 1`; `--case` takes one glob), or a group
  (`--tag read-result`), and cap the spend with `--max-cost-usd`. One run of each case in both arms
  cost about $4.
- Graders named `skill-fired` show whether the skill was invoked; in a two-arm run they are an
  indicator, not part of the score.

Results go to `evals/results/<timestamp>/` (ignored by git): `aggregate-result.json` and
`report.html`.

The answers depend on the live docs at capacitylab.dev: re-run after changing `llms.txt` or a
document under `/docs/`. The run outputs in `_fixtures/runs/` are text in the format of
capacitylab-load 0.26.0; update them when the CLI's output changes.
