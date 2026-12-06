---
name: capacitylab-load
description: Load testing and capacity planning with CapacityLab (capacitylab-load CLI, LOAD/ folder, cloud runs). Use when the user asks to load test, stress test, find the capacity or limit of a service, check how many users or requests per second it holds, prepare for a launch, sale or traffic peak, run a soak or night test on production, or gate releases on performance in CI; and when they ask what a load test or a capacitylab-load run showed (its output, report, verdict or next step) or whether the service holds the load.
---

# CapacityLab

Before writing a `LOAD/` folder, running `capacitylab-load` or reading a result, fetch
https://capacitylab.dev/llms.txt and follow it. It is the map: where the user's product is in the
program, the order of work, the rules, the commands, and which document under
https://capacitylab.dev/docs/ holds each detail. Fetch those documents when a step needs them
instead of relying on memory: the format and the service change.

Read them whole, not a summary: a summary answering one question drops the rules. With a fetch tool
that answers a prompt about the page, ask for the complete text verbatim; or run
`curl -fsSL https://capacitylab.dev/llms.txt`.

- First setup in a project: https://capacitylab.dev/docs/onboard.md.
- Reading a run: https://capacitylab.dev/docs/results.md.
- The CLI: `curl -fsSL https://capacitylab.dev/install.sh | sh`; `capacitylab-load --help` lists
  the commands and flags of the installed version.
- After every run, yours or one whose output the user shows you, follow the Rules of llms.txt: what
  to tell the user and what to record in `LOAD/README.md`.
