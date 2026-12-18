"use client";

import { useState } from "react";
import Link from "@/components/ui/app-link";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Power, RotateCcw } from "lucide-react";
import { rebootServer } from "@/lib/api/settings";
import { apiMessage } from "@/lib/api/error-message";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useServerRestart } from "@/components/sections/server-restart-overlay";

export function RebootRequiredBanner({ canManage }) {
  const t = useTranslations("rebootBanner");
  const { start } = useServerRestart();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    try {
      await rebootServer(0);
      setConfirming(false);
      start();
    } catch (error) {
      toast.error(apiMessage(error, t("failed")));
    } finally {
      setPending(false);
    }
  }

  return (
    // One centred line where it fits; on a phone the icon at the top beside left-aligned text and the
    // buttons under the text, instead of a centred stack of wrapped lines and 44px-tall buttons.
    <div className="relative flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-warning/30 bg-background px-4 py-2.5 text-sm text-foreground before:pointer-events-none before:absolute before:inset-0 before:bg-warning/15 before:content-[''] md:items-center md:justify-center md:py-2">
      <span className="flex min-w-0 flex-1 items-start gap-2 md:flex-none md:items-center">
        <RotateCcw className="mt-0.5 size-4 shrink-0 text-warning md:mt-0" aria-hidden />
        <span className="min-w-0">
          <span className="font-medium">{t("message")}</span>{" "}
          <span className="text-muted-foreground">{t("waitForInstalls")}</span>
        </span>
      </span>

      {canManage ? (
        <span className="flex basis-full items-center gap-2 ps-6 md:basis-auto md:ps-0">
          <Button
            variant="destructive"
            size="sm"
            className="h-8 md:h-7"
            onClick={() => setConfirming(true)}
          >
            {t("action")}
          </Button>

          <Button asChild variant="ghost" size="sm" className="h-8 md:h-7">
            <Link href="/settings/maintenance">{t("options")}</Link>
          </Button>
        </span>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => !open && setConfirming(false)}
        icon={Power}
        tone="destructive"
        title={t("confirmTitle")}
        description={t("confirmDescription")}
        cancelLabel={t("confirmCancel")}
        confirmLabel={t("confirmSubmit")}
        pending={pending}
        onConfirm={confirm}
      />
    </div>
  );
}
