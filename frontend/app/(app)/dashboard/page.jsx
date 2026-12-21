import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { ShieldOff } from "lucide-react";
import { EmptyState } from "@/components/data-table/empty-state";
import { getPermissions } from "@/lib/permissions/get-permissions";
import { can } from "@/lib/permissions/can";
import { getServerFacts } from "@/lib/server/get-server-facts";
import { getServerHistory } from "@/lib/server/get-server-history";
import { historySeries } from "@/lib/server/history-series";
import { getServerProcesses } from "@/lib/server/get-server-processes";
import { getServiceHealth } from "@/lib/server/get-service-health";
import { getAllApplications } from "@/lib/applications/get-applications";
import { getEngines } from "@/lib/databases/get-databases";
import { attentionFindings } from "@/lib/dashboard/attention";
import { DashboardSetupNotes } from "@/components/dashboard/setup-notes";
import { getSetup } from "@/lib/setup/get-setup";
import { getDashboardOverview } from "@/lib/dashboard/get-overview";
import { GettingStarted } from "@/components/dashboard/getting-started";
import { isServedOverTls } from "@/components/applications/tls-mark";
import { LiveMetricsSection } from "@/components/dashboard/live-metrics-section";
import { ServerInfoCard } from "@/components/dashboard/server-info-card";
import { AttentionPanel } from "@/components/dashboard/attention-panel";
import { DashboardHero } from "@/components/dashboard/dashboard-hero";
import { DashboardOverviewSection, DashboardOverviewSkeleton } from "@/components/dashboard/dashboard-overview-section";
import { AttentionSkeleton, DashboardHeroSkeleton } from "@/components/dashboard/dashboard-skeletons";
import { SkCard, SkFacts } from "@/components/ui/skeleton-kit";
import { ProcessesCard } from "@/components/dashboard/processes-card";
import { PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await getTranslations("serverDashboard");
  return { title: t("title") };
}

async function readApplications() {
  const [result, appCatalog] = await Promise.all([getAllApplications(), getPermissions("application").catch(() => null)]);
  const known = !result.failed;
  const applications = known ? result.applications : [];
  const startApp = known && applications.length === 1 && !isServedOverTls(applications[0]) ? applications[0] : null;
  return {
    known,
    applications,
    startApp,
    firstRun: known && (applications.length === 0 || startApp !== null),
    // The setup card already warns about missing HTTPS on the first application.
    attention: attentionFindings(applications, appCatalog).filter((finding) => !(startApp && finding.id === `insecure:${startApp.id}`)),
  };
}

async function HeroSection({ later, facts, canCreate, canViewLogs }) {
  const [health, state] = await Promise.all([later.health, later.applications]);
  return (
    <DashboardHero
      facts={facts}
      health={health}
      findings={state?.attention ?? []}
      applications={state?.known ? state.applications : null}
      canCreate={canCreate}
      canViewLogs={canViewLogs}
    />
  );
}

async function AttentionSection({ later, facts, canCreate, canViewApplications, canViewServices }) {
  const [health, state] = await Promise.all([later.health, later.applications]);
  return (
    <>
      {state?.firstRun ? (
        <GettingStarted
          done={state.startApp ? 2 : 1}
          sslHref={state.startApp ? `/applications/${state.startApp.id}/domains?tab=ssl` : null}
          canCreate={canCreate}
          ip={facts?.public_ip ?? facts?.ip}
        />
      ) : null}
      {canViewApplications || health ? (
        <AttentionPanel
          findings={state?.attention ?? []}
          health={health}
          applicationsKnown={Boolean(state?.known) || !canViewApplications}
          canViewServices={canViewServices}
        />
      ) : null}
    </>
  );
}

async function ServerInfoSection({ later, facts, canViewServices }) {
  const [health, engines] = await Promise.all([later.health, later.engines]);
  return (
    <ServerInfoCard
      facts={facts}
      health={health}
      engines={engines?.engines ?? []}
      enginesFailed={Boolean(engines?.failed)}
      canViewServices={canViewServices}
    />
  );
}

export default async function DashboardPage() {
  const [permissions, t, tDenied] = await Promise.all([
    getPermissions(),
    getTranslations("serverDashboard"),
    getTranslations("common.permissionDenied"),
  ]);

  const canViewSetup = can(permissions, "setting", "view");

  // Redirecting from the landing route would cause a loop.
  const allowed = can(permissions, "dashboard", "view");
  const canManage = can(permissions, "dashboard", "manage");
  const canViewApplications = can(permissions, "application", "view");
  const canViewDatabases = can(permissions, "database", "view");
  const overviewRead = allowed
    ? getDashboardOverview({
        databases: canViewDatabases,
        cronjobs: can(permissions, "cronjob", "view"),
        systemUsers: can(permissions, "system_user", "view"),
        firewall: can(permissions, "firewall", "view"),
      })
    : null;
  const setupRead = canViewSetup ? getSetup() : null;
  // Slower reads start now, but only the section that shows them waits.
  const later = allowed
    ? {
        health: getServiceHealth(),
        engines: canViewDatabases ? getEngines() : Promise.resolve({ engines: [] }),
        applications: canViewApplications ? readApplications() : Promise.resolve(null),
      }
    : null;
  const [facts, processResult, history] = allowed
    ? await Promise.all([getServerFacts(), getServerProcesses(), getServerHistory()])
    : [null, { data: [], failed: false }, []];
  const canViewServices = can(permissions, "service", "view");

  return (
    <div className="space-y-6">
      {allowed ? (
        <Suspense fallback={<DashboardHeroSkeleton />}>
          <HeroSection
            later={later}
            facts={facts}
            canCreate={can(permissions, "application", "manage")}
            canViewLogs={can(permissions, "logs", "view")}
          />
        </Suspense>
      ) : (
        <PageHeader title={t("title")} subtitle={t("subtitle")} />
      )}

      {allowed ? (
        <Suspense fallback={<DashboardOverviewSkeleton />}>
          <DashboardOverviewSection
            applications={canViewApplications ? later.applications.then((state) => (state.known ? state.applications : null)) : undefined}
            read={overviewRead}
            canManageFirewall={can(permissions, "firewall", "manage")}
          />
        </Suspense>
      ) : null}

      {setupRead ? (
        <Suspense fallback={null}>
          <DashboardSetupNotes read={setupRead} />
        </Suspense>
      ) : null}

      {allowed ? (
        <>
          <Suspense fallback={<AttentionSkeleton />}>
            <AttentionSection
              later={later}
              facts={facts}
              canCreate={can(permissions, "application", "manage")}
              canViewApplications={canViewApplications}
              canViewServices={canViewServices}
            />
          </Suspense>
          <LiveMetricsSection
            timeZone={facts?.timezone}
            history={historySeries(history)}
            between={
              <Suspense fallback={<SkCard><SkFacts count={8} /></SkCard>}>
                <ServerInfoSection later={later} facts={facts} canViewServices={canViewServices} />
              </Suspense>
            }
          />
          <ProcessesCard
            data={processResult.data}
            failed={processResult.failed}
            total={processResult.total}
            canManage={canManage}
          />
        </>
      ) : (
        <EmptyState
          icon={ShieldOff}
          title={tDenied("title", { feature: t("title") })}
          description={tDenied("description")}
        />
      )}
    </div>
  );
}
