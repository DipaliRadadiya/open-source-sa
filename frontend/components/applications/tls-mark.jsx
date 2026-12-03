import { ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { HoverHint } from "@/components/ui/hover-hint";

export function isServedOverTls(application) {
  return String(application?.url ?? "").startsWith("https://");
}

// Served over HTTPS with a certificate browsers warn about (self-signed). null = not known, shown as secured.
export function browsersWarn(application) {
  return isServedOverTls(application) && application?.certificate_trusted === false;
}

export function tlsLabelKey(application) {
  if (browsersWarn(application)) return "domains.tabs.untrusted";
  return isServedOverTls(application) ? "domains.secured" : "domains.noCertificate";
}

export function TlsMark({ application, label, className }) {
  if (!application?.url) return null;

  const secure = isServedOverTls(application);
  const warn = browsersWarn(application);
  const Icon = warn ? ShieldAlert : secure ? ShieldCheck : ShieldOff;

  return (
    <HoverHint content={label}><Icon
      role="img"
      aria-label={label}
      className={cn(
        "size-3.5 shrink-0",
        warn ? "text-warning" : secure ? "text-success" : "text-muted-foreground",
        className,
      )}
    /></HoverHint>
  );
}
