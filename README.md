# CapacityLab plugin for coding agents

A Claude Code plugin with one skill: when you talk about load testing, capacity or a traffic peak, it sends the agent to CapacityLab's current docs (https://capacitylab.dev/llms.txt) and the `capacitylab-load` CLI.

```bash
claude plugin marketplace add CapacityLove/capacitylab-agent-plugin
claude plugin install capacitylab-load@capacitylab
```

Updates: turn on auto-update for the `capacitylab` marketplace in `/plugin` → Marketplaces, or run `claude plugin update capacitylab-load@capacitylab`.

The CLI and the service: https://capacitylab.dev. This repository holds only the plugin.
