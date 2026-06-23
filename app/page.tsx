import {
  DashboardUnavailable,
  PortfolioDashboard,
} from "./_components/portfolio-dashboard";
import { getDashboardData } from "./_lib/dashboard-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function Page() {
  const data = await getDashboardData();

  return data.kind === "available" ? (
    <PortfolioDashboard data={data} />
  ) : (
    <DashboardUnavailable observedAt={data.observedAt} reason={data.reason} />
  );
}
