import Link from "@/components/ui/app-link";
import { getTranslations } from "next-intl/server";
import { AppWindow, ChevronRight, Clock, Database, ShieldAlert, ShieldCheck, ShieldOff, ShieldQuestion, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { FirewallQuickSwitch } from "@/components/dashboard/firewall-quick-switch";
import { HoverHint } from "@/components/ui/hover-hint";
import { ICON_TILE, ICON_TILE_TONES } from "@/components/ui/head-icon";

const CELL = "min-w-0 bg-card shadow-[inset_-1px_0_0_var(--border),inset_0_-1px_0_var(--border)]";

const FIREWALL = {
  on: { icon: ShieldCheck, tone: "success", value: "text-success" },
  off: { icon: ShieldOff, tone: "destructive", value: "text-destructive" },
  exposed: { icon: ShieldAlert, tone: "warning", value: "text-warning" },
  unknown: { icon: ShieldQuestion, tone: "neutral", value: "text-muted-foreground" },
};

const TONES = ICON_TILE_TONES;

// As on Central's overview tiles (Krishna, 17 Dec): a narrow tile stacks its icon over the name so
// "Cron Jobs" and "System Users" never break over two lines, and its chevron moves to the corner.
function Tile({ href, icon: Icon, label, value, sub, hint, tone = "info", valueTone, control, className }) {
  const body = (
    <>
      <span className={cn("flex size-9 shrink-0 items-center justify-center", ICON_TILE, TONES[tone])}>
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="w-full min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-muted-foreground">{label}</span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <span className={cn("text-xl leading-tight font-semibold tabular-nums", valueTone)}>{value}</span>
          {sub ? <span className="text-xs text-muted-foreground">{sub}</span> : null}
        </span>
      </span>
    </>
  );
  // Every tile, the firewall's too, lays out the same way (Krishna, 17 Dec: its stacked icon stood
  // out in the row); the firewall's switch takes the chevron's place.
  const stack = "flex flex-col items-start gap-2 @[12rem]/tile:flex-row @[12rem]/tile:items-center @[12rem]/tile:gap-3";
  return (
    <li className={cn(CELL, "@container/tile relative flex items-center gap-3 px-4 py-3", className)}>
      {href ? (
        <HoverHint content={hint}><Link href={href} prefetch={false} className={cn("group relative -m-1 min-w-0 flex-1 rounded-sm p-1 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring", stack)}>
          {body}
          {control ? null : (
            <ChevronRight className="absolute top-1.5 right-1 size-4 shrink-0 text-muted-foreground/60 transition-transform @[12rem]/tile:static group-hover:translate-x-0.5" aria-hidden />
          )}
        </Link></HoverHint>
      ) : (
        <div className={cn("min-w-0 flex-1", stack)}>{body}</div>
      )}
      {control ? <span className="absolute top-4 right-4 flex shrink-0 items-center @[12rem]/tile:static">{control}</span> : null}
    </li>
  );
}

export async function DashboardOverview({ applications, overview, canManageFirewall = false }) {
  const t = await getTranslations("serverDashboard.overview");
  const ta = await getTranslations("applications");
  const td = await getTranslations("databases");
  const tc = await getTranslations("cronJobs");
  const tu = await getTranslations("systemUsers");
  const tf = await getTranslations("firewall");
  const shown = (value) => (value === null || value === undefined ? "—" : value);

  const tiles = [];
  if (applications !== undefined) {
    tiles.push({
      key: "applications",
      href: "/applications",
      icon: AppWindow,
      label: ta("title"),
      value: shown(applications?.length),
    });
  }
  if (overview.databases !== undefined) tiles.push({ key: "databases", href: "/databases", icon: Database, label: td("title"), value: shown(overview.databases) });
  if (overview.cronjobs !== undefined) tiles.push({ key: "cronjobs", href: "/cron-jobs", icon: Clock, label: tc("title"), value: shown(overview.cronjobs) });
  if (overview.systemUsers !== undefined) tiles.push({ key: "systemUsers", href: "/system-users", icon: Users, label: tu("title"), value: shown(overview.systemUsers) });
  if (overview.firewall) {
    const { state, rules } = overview.firewall;
    const look = FIREWALL[state] ?? FIREWALL.unknown;
    tiles.push({
      key: "firewall",
      href: "/firewall",
      icon: look.icon,
      tone: look.tone,
      valueTone: look.value,
      label: tf("title"),
      value: t(`firewall.${state}`),
      sub: state === "on" && rules !== null ? t("firewallRules", { count: rules }) : null,
      hint: t(`firewall.${state}Hint`),
      control: canManageFirewall ? (
        <FirewallQuickSwitch enabled={overview.firewall.enabled} canManage={canManageFirewall} label={tf("title")} />
      ) : null,
    });
  }

  if (!tiles.length) return null;
  // Two per row on a narrow card: only a last tile that would sit alone takes the whole row (a Docker
  // server has no Databases tile, so there the Firewall fits beside System Users).
  if (tiles.length % 2 === 1) tiles[tiles.length - 1].className = "col-span-2 @3xl/tiles:col-span-1";

  return (
    <section aria-label={t("label")} className="@container/tiles overflow-hidden rounded-xl border bg-card">
      {/* Two per row until the card is 48rem wide, then all in one row (Central's tiles). */}
      <ul className={cn("-mr-px -mb-px grid grid-cols-2", tiles.length === 5 ? "@3xl/tiles:grid-cols-5" : tiles.length === 4 ? "@3xl/tiles:grid-cols-4" : "@3xl/tiles:grid-cols-3")}>
        {tiles.map(({ key, ...tile }) => (
          <Tile key={key} {...tile} />
        ))}
      </ul>
    </section>
  );
}
