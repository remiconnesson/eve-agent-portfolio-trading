import {
  Activity,
  BarChart3,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  CircleDollarSign,
  Database,
  Landmark,
  ListChecks,
  LockKeyhole,
  Radar,
  ShieldCheck,
  TrendingUp,
  WalletCards,
} from "lucide-react";
import type { ReactNode } from "react";

import type {
  AvailableDashboardData,
  MarketSummary,
} from "../_lib/dashboard-data";
import { RefreshButton } from "./refresh-button";

const currency = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 2,
  style: "currency",
});

const percentage = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
  style: "percent",
});

const dateTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});

export function PortfolioDashboard({
  data,
}: {
  readonly data: AvailableDashboardData;
}) {
  const { history, market, portfolio } = data;
  const cashRatio = ratio(portfolio.cashUsd, portfolio.netAssetValueUsd);
  const investedRatio = ratio(
    portfolio.marketValueUsd,
    portfolio.netAssetValueUsd,
  );
  const unrealizedPnlUsd = portfolio.positions.reduce(
    (total, position) => total + position.unrealizedPnlUsd,
    0,
  );
  const maxPositionWeight = Math.max(
    0,
    ...portfolio.positions.map((position) => position.weightPct),
  );
  const maxSectorWeight = largestSectorWeight(portfolio.positions);
  const decisionCount = history.reduce(
    (total, cycle) => total + cycle.decisions.length,
    0,
  );

  return (
    <main className="dashboard-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <TrendingUp aria-hidden="true" size={18} strokeWidth={2.2} />
          </span>
          <span>
            <strong>Paper Portfolio</strong>
            <small>Autonomous research desk</small>
          </span>
        </div>

        <div className="topbar-actions">
          <MarketBadge market={market} />
          <span className="data-source">
            <Database aria-hidden="true" size={14} />
            {data.storage === "neon" ? "Neon live" : "Local data"}
          </span>
          <RefreshButton />
        </div>
      </header>

      <section className="page-heading">
        <div>
          <p className="eyebrow">Portfolio overview</p>
          <h1>Capital, decisions, and risk in one view.</h1>
          <p className="page-description">
            The agent reviews US equities during regular market hours and records
            every paper decision with its evidence and risk check.
          </p>
        </div>
        <div className="as-of">
          <span>Portfolio as of</span>
          <strong>{formatDateTime(portfolio.asOf)}</strong>
          <small>New York time</small>
        </div>
      </section>

      <section aria-label="Portfolio metrics" className="metric-grid">
        <MetricCard
          detail={`Version ${portfolio.version}`}
          icon={<Landmark aria-hidden="true" size={18} />}
          label="Net asset value"
          value={currency.format(portfolio.netAssetValueUsd)}
        />
        <MetricCard
          detail={`${percentage.format(cashRatio)} of NAV`}
          icon={<CircleDollarSign aria-hidden="true" size={18} />}
          label="Cash"
          value={currency.format(portfolio.cashUsd)}
        />
        <MetricCard
          detail={pnlLabel(unrealizedPnlUsd)}
          icon={<BarChart3 aria-hidden="true" size={18} />}
          label="Invested"
          tone={unrealizedPnlUsd < 0 ? "negative" : "neutral"}
          value={currency.format(portfolio.marketValueUsd)}
        />
        <MetricCard
          detail={`${portfolio.constraints.maxPositions} position limit`}
          icon={<BriefcaseBusiness aria-hidden="true" size={18} />}
          label="Open positions"
          value={String(portfolio.positions.length)}
        />
      </section>

      <section className="primary-grid">
        <section className="panel holdings-panel">
          <PanelHeading
            detail="Prices and paper P&L from the latest stored marks"
            icon={<WalletCards aria-hidden="true" size={17} />}
            title="Holdings"
          />
          {portfolio.positions.length === 0 ? (
            <EmptyHoldings />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Ticker</th>
                    <th scope="col">Shares</th>
                    <th scope="col">Price</th>
                    <th scope="col">Market value</th>
                    <th scope="col">Weight</th>
                    <th scope="col">Unrealized P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolio.positions.map((position) => (
                    <tr key={position.ticker}>
                      <td>
                        <span className="ticker-cell">
                          <strong>{position.ticker}</strong>
                          <small>{position.sector}</small>
                        </span>
                      </td>
                      <td>{position.shares.toLocaleString("en-US")}</td>
                      <td>{currency.format(position.lastPriceUsd)}</td>
                      <td>{currency.format(position.marketValueUsd)}</td>
                      <td>{position.weightPct.toFixed(1)}%</td>
                      <td className={position.unrealizedPnlUsd < 0 ? "negative" : "positive"}>
                        {signedCurrency(position.unrealizedPnlUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="panel allocation-panel">
          <PanelHeading
            detail="Current use of portfolio capital"
            icon={<Activity aria-hidden="true" size={17} />}
            title="Allocation"
          />
          <div className="allocation-visual">
            <svg aria-label={`${percentage.format(cashRatio)} cash allocation`} className="allocation-ring" role="img" viewBox="0 0 120 120">
              <circle className="allocation-ring-cash" cx="60" cy="60" fill="none" pathLength="100" r="48" strokeWidth="12" />
              {investedRatio > 0 ? (
                <circle
                  className="allocation-ring-invested"
                  cx="60"
                  cy="60"
                  fill="none"
                  pathLength="100"
                  r="48"
                  strokeDasharray={`${investedRatio * 100} ${100 - investedRatio * 100}`}
                  strokeWidth="12"
                />
              ) : null}
            </svg>
            <div className="allocation-center">
              <strong>{percentage.format(cashRatio)}</strong>
              <span>cash</span>
            </div>
          </div>
          <div className="allocation-legend">
            <div>
              <span><i className="legend-dot cash" />Cash</span>
              <strong>{currency.format(portfolio.cashUsd)}</strong>
            </div>
            <div>
              <span><i className="legend-dot invested" />Invested</span>
              <strong>{currency.format(portfolio.marketValueUsd)}</strong>
            </div>
          </div>
        </aside>
      </section>

      <section className="secondary-grid">
        <section className="panel activity-panel">
          <PanelHeading
            detail={`${history.length} cycles and ${decisionCount} decisions loaded`}
            icon={<ListChecks aria-hidden="true" size={17} />}
            title="Decision log"
          />
          {history.length === 0 ? (
            <div className="empty-activity">
              <span className="empty-icon"><Bot aria-hidden="true" size={22} /></span>
              <div>
                <strong>No research cycles yet</strong>
                <p>
                  The schedule checks every 30 minutes on weekdays. It records a
                  cycle only during the regular US session.
                </p>
              </div>
            </div>
          ) : (
            <div className="cycle-list">
              {history.slice(0, 6).map((cycle) => (
                <article className="cycle" key={cycle.id}>
                  <div className="cycle-rail">
                    <span />
                  </div>
                  <div className="cycle-content">
                    <header>
                      <div>
                        <strong>{formatDateTime(cycle.completedAt)}</strong>
                        <small>Cycle {cycle.id.slice(0, 8)}</small>
                      </div>
                      <span className="cycle-version">
                        v{cycle.portfolioBeforeVersion} → v{cycle.portfolioAfterVersion}
                      </span>
                    </header>
                    <p>{cycle.keyMarketContext}</p>
                    <div className="decision-list">
                      {cycle.decisions.length === 0 ? (
                        <span className="configuration-event">Portfolio mandate updated</span>
                      ) : (
                        cycle.decisions.map((entry) => (
                          <div className="decision" key={`${cycle.id}-${entry.decision.ticker}`}>
                            <span className={`action-badge ${entry.decision.action.toLowerCase()}`}>
                              {entry.decision.action}
                            </span>
                            <strong>{entry.decision.ticker}</strong>
                            <span>{entry.decision.confidence}% confidence</span>
                            <span className={entry.result.riskPassed ? "risk-passed" : "risk-rejected"}>
                              {entry.result.riskPassed ? "Risk passed" : "Rejected"}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <aside className="panel risk-panel">
          <PanelHeading
            detail="Enforced before the portfolio changes"
            icon={<ShieldCheck aria-hidden="true" size={17} />}
            title="Risk controls"
          />
          <div className="risk-list">
            <RiskMeter
              current={maxPositionWeight}
              label="Largest position"
              limit={portfolio.constraints.maxPositionPct}
            />
            <RiskMeter
              current={maxSectorWeight}
              label="Largest sector"
              limit={portfolio.constraints.maxSectorPct}
            />
            <RiskMeter
              current={portfolio.constraints.maxSingleTradePct}
              label="Single trade cap"
              limit={portfolio.constraints.maxSingleTradePct}
            />
          </div>
          <dl className="risk-facts">
            <div>
              <dt>Minimum cash</dt>
              <dd>{portfolio.constraints.minCashPct}%</dd>
            </div>
            <div>
              <dt>Trade confidence</dt>
              <dd>≥ {portfolio.constraints.minTradeConfidence}</dd>
            </div>
            <div>
              <dt>Position count</dt>
              <dd>≤ {portfolio.constraints.maxPositions}</dd>
            </div>
          </dl>
          <div className="guardrail-note">
            <LockKeyhole aria-hidden="true" size={16} />
            <span>Long only. Whole shares. No leverage or brokerage access.</span>
          </div>
        </aside>
      </section>

      <section className="panel watchlist-panel">
        <PanelHeading
          detail="Names eligible for research and paper purchases"
          icon={<Radar aria-hidden="true" size={17} />}
          title="Research watchlist"
        />
        {portfolio.watchlist.length === 0 ? (
          <div className="empty-watchlist">No watchlist names configured.</div>
        ) : (
          <div className="watchlist-grid">
            {portfolio.watchlist.map((entry) => (
              <article className="watchlist-card" key={entry.ticker}>
                <header>
                  <span className="ticker-mark">{entry.ticker.slice(0, 1)}</span>
                  <div>
                    <strong>{entry.ticker}</strong>
                    <small>{entry.sector}</small>
                  </div>
                  <span className="queue-badge">Research queue</span>
                </header>
                <p>{entry.thesis ?? "No thesis has been recorded for this name yet."}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer>
        <span>Paper portfolio only. Not investment advice.</span>
        <span>eve · Finnhub · SEC EDGAR · Neon</span>
      </footer>
    </main>
  );
}

export function DashboardUnavailable({
  observedAt,
  reason,
}: {
  readonly observedAt: string;
  readonly reason: string;
}) {
  return (
    <main className="dashboard-shell unavailable-shell">
      <div className="unavailable-card">
        <span className="brand-mark"><TrendingUp aria-hidden="true" size={18} /></span>
        <p className="eyebrow">Portfolio dashboard</p>
        <h1>Data is temporarily unavailable.</h1>
        <p>{reason}</p>
        <small>Last attempted {formatDateTime(observedAt)}</small>
        <RefreshButton />
      </div>
    </main>
  );
}

function MetricCard({
  detail,
  icon,
  label,
  tone = "neutral",
  value,
}: {
  readonly detail: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly tone?: "negative" | "neutral";
  readonly value: string;
}) {
  return (
    <article className="metric-card">
      <header>
        <span>{label}</span>
        <i>{icon}</i>
      </header>
      <strong>{value}</strong>
      <small className={tone}>{detail}</small>
    </article>
  );
}

function PanelHeading({
  detail,
  icon,
  title,
}: {
  readonly detail: string;
  readonly icon: ReactNode;
  readonly title: string;
}) {
  return (
    <header className="panel-heading">
      <div>
        <span className="panel-icon">{icon}</span>
        <h2>{title}</h2>
      </div>
      <p>{detail}</p>
    </header>
  );
}

function MarketBadge({ market }: { readonly market: MarketSummary }) {
  const description = marketDescription(market);
  return (
    <span className={`market-badge ${market.kind}`} title={description.detail}>
      <i />
      {description.label}
    </span>
  );
}

function EmptyHoldings() {
  return (
    <div className="empty-holdings">
      <span className="empty-icon"><BriefcaseBusiness aria-hidden="true" size={24} /></span>
      <strong>Capital is fully in cash</strong>
      <p>
        No position has passed the evidence and risk checks yet. The agent can
        still record HOLD decisions without forcing a trade.
      </p>
      <span className="schedule-note">
        <CalendarClock aria-hidden="true" size={15} />
        Next eligible cycle runs during the regular US session
      </span>
    </div>
  );
}

function RiskMeter({
  current,
  label,
  limit,
}: {
  readonly current: number;
  readonly label: string;
  readonly limit: number;
}) {
  const fill = limit > 0 ? Math.min((current / limit) * 100, 100) : 0;
  return (
    <div className="risk-meter">
      <div>
        <span>{label}</span>
        <strong>{current.toFixed(1)}% <small>of {limit}%</small></strong>
      </div>
      <progress aria-label={`${label}: ${current.toFixed(1)}% of ${limit}%`} max={100} value={fill} />
    </div>
  );
}

function largestSectorWeight(
  positions: AvailableDashboardData["portfolio"]["positions"],
): number {
  const totals = new Map<string, number>();
  for (const position of positions) {
    totals.set(
      position.sector,
      (totals.get(position.sector) ?? 0) + position.weightPct,
    );
  }
  return Math.max(0, ...totals.values());
}

function marketDescription(market: MarketSummary): {
  readonly detail: string;
  readonly label: string;
} {
  switch (market.kind) {
    case "open":
      return { detail: `${market.exchange} regular session`, label: "Market open" };
    case "closed":
      if (market.holiday) {
        return { detail: market.holiday, label: "Market holiday" };
      }
      if (market.session === "pre-market") {
        return { detail: `${market.exchange} pre-market session`, label: "Pre-market" };
      }
      if (market.session === "post-market") {
        return { detail: `${market.exchange} post-market session`, label: "Post-market" };
      }
      return { detail: `${market.exchange} regular session is closed`, label: "Market closed" };
    case "unavailable":
      return { detail: market.reason, label: "Market data offline" };
  }
}

function ratio(value: number, total: number): number {
  return total > 0 ? value / total : 0;
}

function pnlLabel(value: number): string {
  if (value === 0) return "No unrealized P&L";
  return `${signedCurrency(value)} unrealized`;
}

function signedCurrency(value: number): string {
  if (value === 0) return currency.format(0);
  return `${value > 0 ? "+" : "−"}${currency.format(Math.abs(value))}`;
}

function formatDateTime(value: string): string {
  return dateTime.format(new Date(value));
}
