import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useRefresh } from "@/hooks/use-refresh";
import { installEngine } from "@/lib/api/databases";
import { installPhpVersion } from "@/lib/api/php";
import { installNodeVersion } from "@/lib/api/node";
import { apiMessage } from "@/lib/api/error-message";
import { installTarget, rangeLabel } from "@/lib/runtime/version-range";
import { RequiredServicesPanel } from "@/components/applications/required-services-panel";

const RUNTIME_NAMES = { php: "PHP", node: "Node" };

const ENGINE_LABELS = {
  mysql: "MySQL",
  mariadb: "MariaDB",
  mongodb: "MongoDB",
  postgresql: "PostgreSQL",
};

function servicesFor(type, { phpInstallable, nodeInstallable }) {
  const blockers = Array.isArray(type?.blockers) ? type.blockers : [];
  const installable = { php: phpInstallable, node: nodeInstallable };

  return blockers.flatMap((blocker) => {
    const database =
      blocker.kind === "database" ||
      (blocker.kind === "server" && blocker.category === "database");

    if (database) {
      const engine = blocker.engines?.[0] ?? type?.accepted_engines?.[0] ?? null;
      if (!engine) return [];
      return [
        {
          key: `database-${engine}`,
          kind: "database",
          engine,
          name: ENGINE_LABELS[engine] ?? engine,
        },
      ];
    }

    const runtime =
      blocker.kind === "runtime"
        ? blocker.runtime
        : blocker.kind === "server" && blocker.category === "runtime"
          ? blocker.runtime
          : null;
    if (!runtime) return [];

    const target = blocker.suggest
      ? { version: blocker.suggest, eol: Boolean(blocker.suggestEol) }
      : installTarget(installable[runtime], blocker.range ?? null);
    const version = target?.version ?? null;
    const label = RUNTIME_NAMES[runtime] ?? runtime;

    return [
      {
        key: `runtime-${runtime}`,
        kind: runtime,
        version,
        requirement: blocker.range ? rangeLabel(blocker.range) : null,
        eol: Boolean(target?.eol),
        name: version ? `${label} ${version}` : blocker.label ? `${label} ${blocker.label}` : label,
      },
    ];
  });
}

function liveState(row, { engines, phpVersions, nodeVersions, canInstall, errors }) {
  if (errors[row.key]) return "failed";

  if (row.kind === "database") {
    const engine = (engines ?? []).find((item) => item?.engine === row.engine);
    if (engine?.installed === true && engine?.running === true) return "installed";
    if (engine?.install_status === "installing") return "installing";
    if (engine?.install_status === "failed") return "failed";
    if (engine && engine.installable === false && !engine.installed) return "impossible";
    if (!canInstall.database) return "denied";
    return "missing";
  }

  if (!row.version) return "impossible";

  const versions = (row.kind === "php" ? phpVersions : nodeVersions) ?? [];
  const found = versions.find((item) => item?.version === row.version);
  if (found && (!found.status || found.status === "ready")) return "installed";
  if (found?.status === "installing") return "installing";
  if (found?.status === "failed") return "failed";
  if (!canInstall[row.kind]) return "denied";
  return "missing";
}

const INSTALL = {
  php: (row) => installPhpVersion(row.version),
  node: (row) => installNodeVersion(row.version),
  database: (row) => installEngine(row.engine),
};

const POLL_MS = 4000;

// Names of what still has to be installed, for the Review and create list.
export function requiredServiceNames(type, installable) {
  return servicesFor(type, installable).map((row) => row.name);
}

export function RequiredServices({
  type,
  engines = [],
  phpVersions = [],
  nodeVersions = [],
  phpInstallable = [],
  nodeInstallable = [],
  canInstall = {},
}) {
  const { refresh } = useRefresh();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});

  const [rows] = useState(() => servicesFor(type, { phpInstallable, nodeInstallable }));

  const services = useMemo(
    () =>
      rows.map((row) => {
        const state = liveState(row, { engines, phpVersions, nodeVersions, canInstall, errors });

        return {
          ...row,
          state,
          reason:
            state === "impossible" && row.kind === "database"
              ? ((engines ?? []).find((item) => item?.engine === row.engine)?.unavailable?.reason ??
                null)
              : null,
        };
      }),
    [rows, engines, phpVersions, nodeVersions, canInstall, errors],
  );

  const working = services.some((service) => service.state === "installing");

  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  const start = useCallback(
    async (only) => {
      const queue = (only ? [only] : services).filter(
        (service) => service.state === "missing" || service.state === "failed",
      );
      if (queue.length === 0) return;

      setBusy(true);
      setErrors((current) => {
        const next = { ...current };
        for (const service of queue) delete next[service.key];
        return next;
      });

      for (const service of queue) {
        try {
          await INSTALL[service.kind](service);
        } catch (error) {
          setErrors((current) => ({ ...current, [service.key]: apiMessage(error) }));
          toast.error(apiMessage(error));
          break;
        }
      }

      setBusy(false);
      refresh();
    },
    [services, refresh],
  );

  if (rows.length === 0) return null;

  return (
    <RequiredServicesPanel
      typeTitle={type?.title ?? type?.name ?? ""}
      services={services.map((service) => ({
        ...service,
        error: errors[service.key] ?? null,
      }))}
      busy={busy}
      onInstall={() => start()}
      onRetry={(service) => start(service)}
    />
  );
}
