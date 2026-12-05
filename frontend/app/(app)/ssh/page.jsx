import { getTranslations } from "next-intl/server";
import { getPermissions } from "@/lib/permissions/get-permissions";
import { can } from "@/lib/permissions/can";
import { read } from "@/lib/api/read";
import { sshKeysResponseSchema } from "@/lib/schemas/ssh-key";
import { systemUsersResponseSchema } from "@/lib/schemas/application";
import { getServerCapabilities } from "@/lib/applications/get-applications";
import { getSettings } from "@/lib/settings/get-settings";
import { SshManagement } from "@/components/ssh/ssh-management";
import { PageHeader } from "@/components/ui/page-header";
import { PermissionDenied } from "@/components/sections/permission-denied";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await getTranslations("ssh");
  return { title: t("title") };
}

// SSH keys and logins share the system users permission (the API checks the same one).
export default async function SshPage({ searchParams }) {
  const sp = await searchParams;
  const [permissions, t] = await Promise.all([getPermissions(), getTranslations("ssh")]);

  if (!can(permissions, "system_user", "view")) return <PermissionDenied title={t("title")} />;

  const [keys, users, { serverIp }, settings] = await Promise.all([
    read("/ssh-keys", sshKeysResponseSchema),
    read("/system-users", systemUsersResponseSchema, { searchParams: { per_page: 100 } }),
    getServerCapabilities(),
    can(permissions, "setting", "view") ? getSettings() : null,
  ]);

  const strip = ({ failed, status, failure, message, debug }) => ({ failed, status, failure, message, debug });

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} />
      <SshManagement
        tab={sp?.tab === "access" ? "access" : "keys"}
        keyRows={keys.data?.ssh_keys ?? []}
        keysRead={strip(keys)}
        users={users.data?.system_users ?? []}
        usersTotal={users.data?.meta?.total ?? null}
        usersRead={strip(users)}
        sshEnforced={users.data?.meta?.ssh_access_enforced ?? null}
        canManage={can(permissions, "system_user", "manage")}
        canOpenSecurity={can(permissions, "setting", "manage")}
        canOpenFirewall={can(permissions, "firewall", "view")}
        login={{ host: serverIp, port: settings?.data?.security?.port ?? null }}
      />
    </div>
  );
}
