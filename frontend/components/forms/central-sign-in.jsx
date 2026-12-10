"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";
import Link from "@/components/ui/app-link";
import { magicLogin } from "@/lib/auth/auth-actions";
import { safeNext } from "@/lib/auth/safe-next";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Card,
  CardContent,
  CardDescription,
  CardTitle,
} from "@/components/ui/card";

export function CentralSignIn() {
  const t = useTranslations("auth.magic");
  const [state, setState] = useState("working");
  const code = useRef(null);
  const started = useRef(false);

  const attempt = useCallback(async () => {
    if (!code.current) {
      setState("invalid");
      return;
    }
    setState("working");
    try {
      const { redirect } = await magicLogin(code.current);
      // A full load so the server reads the new session; replace keeps this page out of history.
      window.location.replace(safeNext(redirect) ?? "/");
    } catch (error) {
      const status = error?.response?.status;
      if (status === 429) setState("limited");
      else if (status === 422) setState("invalid");
      else setState("offline");
    }
  }, []);

  useEffect(() => {
    // The code works once, so a second effect run (Strict Mode) must not send it again.
    if (started.current) return;
    started.current = true;
    code.current = new URLSearchParams(window.location.hash.slice(1)).get("code");
    // Out of the address bar and history: a refresh or Back can't resend a spent code.
    window.history.replaceState(null, "", window.location.pathname);
    attempt();
  }, [attempt]);

  const text = {
    invalid: [t("invalidTitle"), t("invalidBody")],
    limited: [t("limitedTitle"), t("limitedBody")],
    offline: [t("offlineTitle"), t("offlineBody")],
  }[state];

  return (
    <Card className="w-full gap-0 py-0 shadow-xl shadow-black/5">
      <CardContent className="flex flex-col items-center gap-6 py-8 text-center" aria-live="polite">
        <Logo className="h-9 w-auto" />
        {state === "working" ? (
          <>
            <div className="grid gap-1.5">
              <CardTitle as="h1" className="text-xl">{t("working")}</CardTitle>
              <CardDescription className="text-pretty">{t("workingBody")}</CardDescription>
            </div>
            <div className="grid w-full gap-3">
              <Progress indeterminate aria-label={t("working")} />
              <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="size-3.5 text-primary" aria-hidden />
                {t("secure")}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-1.5">
              <CardTitle as="h1" className="text-xl text-balance">{text[0]}</CardTitle>
              <CardDescription className="text-pretty">{text[1]}</CardDescription>
            </div>
            <div className="grid w-full gap-3">
              {state === "offline" ? (
                <>
                  <Button type="button" onClick={attempt}>
                    {t("tryAgain")}
                  </Button>
                  <Link
                    href="/login"
                    prefetch={false}
                    className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {t("usePassword")}
                  </Link>
                </>
              ) : (
                <Button asChild>
                  <Link href="/login" prefetch={false}>
                    {t("usePassword")}
                  </Link>
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
