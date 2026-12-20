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

// The API gates both SSH keys and logins on the system users permission.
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
        keyRows={keys.data?.ssh_keys ?? []}
        keysRead={strip(keys)}
        users={users.data?.system_users ?? []}
        usersRead={strip(users)}
        sshEnforced={users.data?.meta?.ssh_access_enforced ?? null}
        userFilter={Number.parseInt(sp?.user, 10) || null}
        openAdd={sp?.add === "1"}
        canManage={can(permissions, "system_user", "manage")}
        canOpenFirewall={can(permissions, "firewall", "view")}
        login={{ host: serverIp, port: settings?.data?.security?.port ?? null }}
      />
    </div>
  );
}
