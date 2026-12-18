import { roleName, roleDescription } from "@/lib/roles/role-label";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { RoleRowActions } from "@/components/admin/roles/role-row-actions";
import { accessCounts } from "@/lib/roles/granted-count";

export function RolesCards({ roles }) {
  const t = useTranslations("roles");

  return (
    <CardList>
      {roles.map((role) => (
        <CardListItem key={role.id}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 font-medium break-all">{roleName(role, t)}</span>
                {role.is_system ? (
                  <Badge variant="warning" className="font-normal">
                    {t("system")}
                  </Badge>
                ) : null}
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {roleDescription(role, t) || "—"}
              </p>
            </div>
            <div className="-me-2 -mt-1 shrink-0">
              <RoleRowActions role={role} />
            </div>
          </div>

          <CardFactCells
            items={[
              { key: "permissions", label: t("columns.permissions"), children: <Badge variant="secondary">{t("accessCount", accessCounts(role))}</Badge> },
              { key: "created", label: t("columns.created"), children: role.created_at_human },
            ]}
          />
        </CardListItem>
      ))}
    </CardList>
  );
}
