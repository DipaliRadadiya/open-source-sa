import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { removeSshKey } from "@/lib/api/ssh-keys";
import { deployResponseSchema } from "@/lib/schemas/ssh-key";
import { apiMessage } from "@/lib/api/error-message";
import { useRefresh } from "@/hooks/use-refresh";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

// Remove a key from all of its users, or only some.
export function RemoveSshKeyDialog({ sshKey: openKey, onOpenChange }) {
  const t = useTranslations("ssh");
  const { refreshAndWait } = useRefresh();
  const [picked, setPicked] = useState([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  // The last key opened, so the text stays put while the dialog animates closed.
  const [sshKey, setSshKey] = useState(null);
  const [session, setSession] = useState(null);
  if (openKey !== session) {
    setSession(openKey);
    if (openKey) {
      setSshKey(openKey);
      setPicked(openKey.users.map((u) => u.id));
      setError(null);
    }
  }
  const holders = sshKey?.users ?? [];
  const everyone = picked.length === holders.length;
  const named = (sshKey?.names?.length ?? 0) > 1;

  async function confirm() {
    if (!sshKey || picked.length === 0) return;
    setPending(true);
    setError(null);
    try {
      // Everyone: the API's own "all who have it", which also covers users added since this list loaded.
      const { data } = await removeSshKey({ fingerprint: sshKey.fingerprint, system_user_ids: everyone ? null : picked });
      const results = deployResponseSchema.safeParse(data).data?.results ?? [];
      const removed = results.filter((r) => r.status === "removed").length;
      const failed = results.filter((r) => r.status === "failed").map((r) => r.system_user?.username).filter(Boolean);
      await refreshAndWait();
      if (failed.length) {
        setError(t("removePartial", { users: failed.join(", "), count: failed.length }));
        return;
      }
      toast.success(t("toast.removed", { name: sshKey.name, count: removed || picked.length }));
      onOpenChange(false);
    } catch (err) {
      setError(apiMessage(err, t("removeFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmDialog
      open={openKey != null}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
      icon={Trash2}
      tone="destructive"
      title={t("removeTitle", { name: sshKey?.name ?? "" })}
      description={t("removeDescription")}
      cancelLabel={t("cancel")}
      confirmLabel={pending ? t("removing") : t("removeSubmit", { count: picked.length })}
      confirmVariant="destructive"
      confirmDisabled={picked.length === 0}
      pending={pending}
      error={error}
      onConfirm={confirm}
    >
      {holders.length > 1 ? (
        <fieldset className="space-y-1.5" disabled={pending}>
          <legend className="mb-1 text-sm font-medium">{t("removeFrom")}</legend>
          {holders.map((user) => (
            <label key={user.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={picked.includes(user.id)}
                onCheckedChange={(on) =>
                  setPicked((list) => (on === true ? [...new Set([...list, user.id])] : list.filter((id) => id !== user.id)))
                }
              />
              <span className="font-mono">{user.username}</span>
              {named ? <span className="truncate text-muted-foreground">· {user.keyName}</span> : null}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">{t("removeFromOne", { user: holders[0]?.username ?? "" })}</p>
      )}
    </ConfirmDialog>
  );
}
