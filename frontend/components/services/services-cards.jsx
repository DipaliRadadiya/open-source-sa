import Link from "@/components/ui/app-link";

import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { ServiceActions } from "@/components/services/service-actions";
import { installHome } from "@/lib/services/install-home";
import { ServiceBootSwitch } from "@/components/services/service-boot-switch";
import { ServiceStatusBadge } from "@/components/services/service-status-badge";
import { ServiceVersion } from "@/components/services/service-version";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { SizeText } from "@/components/ui/size-text";

export function ServicesCards({ data, phpVersions = [], canManage, busy, setRowBusy }) {
  const t = useTranslations("services");
  const format = useFormatter();

  return (
    <CardList>
      {data.map((service) => {
        const php = phpVersions.find((v) => v.service === service.key);
        const usage = service.usage;
        const cpu = usage?.cpu_percent;

        return (
          <CardListItem
            key={service.key}
            className={cn(
              service.status === "failed" &&
                service.state === "installed" &&
                "border-destructive/30 bg-destructive/5",
            )}
          >
            {/* Central's service card (Krishna, 17 Dec): the name and its actions in the head, then
                Status, Memory, CPU and Start on boot in the framed fact cells (the status beside
                the buttons read as one of them). */}
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-medium break-words">{service.label}</p>
                {service.state !== "installed" ? (
                  (service.install_reason && service.install_reason !== "unknown") ||
                  service.retryable ? (
                  <p className="text-xs whitespace-normal wrap-anywhere text-muted-foreground">
                    {service.install_reason && service.install_reason !== "unknown"
                      ? service.install_message
                      : null}
                    {service.retryable ? (
                      <>
                        {" "}
                        <Link
                          href={installHome(service.key).href}
                          className="font-medium text-foreground underline underline-offset-2"
                        >
                          {t(`state.${installHome(service.key).retryLabel}`)}
                        </Link>
                      </>
                    ) : null}
                  </p>
                  ) : null
                ) : (
                  <p className="font-mono text-xs whitespace-normal wrap-anywhere text-muted-foreground">
                    {service.unit}
                    <ServiceVersion version={service.version} packageVersion={service.package_version} />
                  </p>
                )}
              </div>
              <div className="ms-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
                <ServiceActions
                  service={service}
                  canManage={canManage}
                  phpVersion={php?.version}
                  onBusyChange={(action) => setRowBusy(service.key, action)}
                />
              </div>
            </div>

            <CardFactCells
              items={[
                {
                  key: "status",
                  label: t("columns.status"),
                  children: <ServiceStatusBadge status={service.status} state={service.state} busyAction={busy[service.key]} />,
                },
                {
                  key: "memory",
                  label: t("memoryShort"),
                  children: <Figure value={usage?.memory_human ? <SizeText value={usage.memory_human} /> : null} emptyLabel={t("notMeasured")} />,
                },
                {
                  key: "cpu",
                  label: t("cpuShort"),
                  children: (
                    <Figure
                      value={cpu == null ? null : format.number(cpu / 100, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                      emptyLabel={t("notMeasured")}
                    />
                  ),
                },
                {
                  key: "boot",
                  label: t("columns.boot"),
                  children: <ServiceBootSwitch service={service} canManage={canManage} onBusyChange={(action) => setRowBusy(service.key, action)} />,
                },
              ]}
            />
          </CardListItem>
        );
      })}
    </CardList>
  );
}

function Figure({ value, emptyLabel }) {
  return value == null || value === "" ? (
    <span className="text-muted-foreground">{emptyLabel}</span>
  ) : (
    <span className="font-medium tabular-nums">{value}</span>
  );
}
