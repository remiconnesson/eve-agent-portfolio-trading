---
cron: "*/30 13-21 * * 1-5"
---

Run one scheduled US equity research cycle.

First call `get_market_status`. If the gate is not `open` for the regular session, stop without creating a cycle. The broad UTC schedule intentionally covers both US daylight-saving regimes; the market-status gate is authoritative.

If the gate is open, follow the full research cycle in the standing instructions. Review the current paper portfolio and recent history, research every holding plus only watchlist names with a current reason, decide conservatively, and call `record_portfolio_cycle` exactly once. Persist useful future notes even when every action is HOLD. Never call `configure_portfolio` or `record_last_session_cycle` from this scheduled run.
