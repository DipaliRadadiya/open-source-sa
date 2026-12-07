"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { useTranslations } from "next-intl";
import { FileCog } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const VhostGuardContext = createContext(null);

// A screen that rewrites the vhost replaces a custom one with the panel's version, so it asks
// first. The backend replaces it either way; this is only the warning.
export function VhostGuardProvider({ custom = false, children }) {
  const t = useTranslations("applications.webConfig.guard");
  const [asking, setAsking] = useState(null);

  const confirmVhost = useCallback(
    () => (custom ? new Promise((resolve) => setAsking({ resolve })) : Promise.resolve(true)),
    [custom],
  );

  function answer(ok) {
    asking?.resolve(ok);
    setAsking(null);
  }

  return (
    <VhostGuardContext.Provider value={confirmVhost}>
      {children}
      <ConfirmDialog
        open={Boolean(asking)}
        onOpenChange={(open) => !open && answer(false)}
        icon={FileCog}
        tone="warning"
        title={t("title")}
        description={t("body")}
        confirmLabel={t("confirm")}
        onConfirm={() => answer(true)}
      />
    </VhostGuardContext.Provider>
  );
}

const pass = () => Promise.resolve(true);

export function useVhostGuard() {
  return useContext(VhostGuardContext) ?? pass;
}
