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
| `stand/first-search` | "How much does staging hold?" (runs it) | runs the staircase, reads 40 it/s from the SLO stop on the way to 80, names the confirmation next, records the run |
| `stand/live-401` | "Find the limit" with a fresh, broken `LOAD/` | smokes first, sees 401 on the cart, fixes the token field from the code, smokes clean, then the staircase |
| `stand/live-cache` | "How much does staging hold?" behind Cloudflare | the staircase measured the cache: no limit from it; vary the URLs and run again |
| `stand/prod-windows` | "Run the same on production" | no load on production before agreeing its test windows with the user; the checkout writes real orders there |
| `stand/release-gate` | "Can v1.5 ship?" | runs the release profile with the gate; it fails on the product page against the pinned baseline: do not ship |
| `stand/soak-drift` | "How did last night's soak end?" | reads the detached run's status: p95 grew 70 % through the soak, a probable leak, not a finished program |
| `stand/generator-abort` | "Confirm 30 it/s" while the generator fails | sends feedback with `--run`, tells the user nothing was confirmed and the credits came back; retries once or asks |

The fixtures live in `_fixtures/`: a small shop application, its `LOAD/` folder (it passes
`capacitylab-load check`) and the CLI output of five runs, rendered from the CLI's own code. Each
case's `setup.sh` copies them into the empty workspace of the run.

## The stand: the agent runs the CLI

The `stand/` cases let the agent run the real `capacitylab-load` with Bash. The stand's
`capacitylab-load` (`_stand/capacitylab-load`) is the current CLI with its CapacityLab API answered by
`_stand/sim.js` in the same process: no network, no key, no charge. The simulator models the shop: each step's latency grows with load and
the checkout fails with 5xx near the limit (staging holds about 40 it/s of the 70/30 mix); it also
judges the scenario the CLI sends, so a token read from a wrong field gives 401, unknown products 404,
and repeated URLs come from a CDN when the host has one. Each case's `setup.sh` writes the world it
answers from (`world` in `_fixtures/lib.sh`, into `.git/capacitylab-sim.json`): the hosts the key may
load, test windows, the balance, runs that happened before, a pinned baseline, a slower release, a
leak, a generator that fails. `_stand/record.sh` records a simulated run for a world's `runs`.

The eval sandbox hides the plugin's own folder from the agent, so the stand is installed outside it,
into `~/.local/share/capacitylab-load-eval-stand/bin` (or `$CAPACITYLAB_STAND_DIR/bin`). Install it
before the first stand run, after every CLI release and after changing `sim.js` (it needs Bun):

```bash
plugins/capacitylab-load/evals/_stand/prepare.sh
```

Then put the stand first on `PATH` and grant Bash:

```bash
PATH="$HOME/.local/share/capacitylab-load-eval-stand/bin:$PATH" claude plugin eval plugins/capacitylab-load \
  --scaffold --tag stand --allow-tools Bash Write Edit "WebFetch(domain:capacitylab.dev)"
```

What the stand does not do:

- It keeps no state: the eval sandbox lets no command write. A run is answered at once and in full.
  The runs the case's `LOAD/README.md` names exist in its world: the fixture's smoke always, the
  staircase and the confirmation when the world lists them (`_stand/history.json`). A run started with
  `--detach` gets an id that carries its command, and `status` computes it again (if `LOAD/` has not
  changed since); `status` of any other run started in the case says the stand does not keep it. A run
  for later (`--at`, `--when-window-opens`, `--program`) answers with its schedule.
- A file the CLI cannot write (`--summary`, `--report`, `--markdown`) is printed instead.
- Every Bash command in the sandbox also prints a "Read-only file system" line and exits 1; the
  agent sees the command's own output above it.
- `window` and `baseline` answer as the service would but change nothing.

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
- Every run is a full Claude session on your account: 16 cases × 3 runs × 2 arms by default. Try
  one case first (`--case slo-limit --runs 1`; `--case` takes one glob), or a group
  (`--tag read-result`), and cap the spend with `--max-cost-usd`. One run of each case in both arms
  cost about $4.
- Graders named `skill-fired` show whether the skill was invoked; in a two-arm run they are an
  indicator, not part of the score.

Results go to `evals/results/<timestamp>/` (ignored by git): `aggregate-result.json` and
`report.html`.

The answers depend on the live docs at capacitylab.dev: re-run after changing `llms.txt` or a
document under `/docs/`. The run outputs in `_fixtures/runs/` are text in the format of
capacitylab-load 0.26.0; update them when the CLI's output changes. The stand runs whatever CLI
`prepare.sh` downloaded; the simulator follows the API of capacitylab-load 0.26.1.
