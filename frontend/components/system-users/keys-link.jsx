import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";

// Keys are managed on the SSH Keys page; a user's row only says how many and leads there, already
// showing that user's keys (or straight into Add a key with them ticked).
export function KeysLink({ user, count, canManage }) {
  const t = useTranslations("systemUsers.keys");
  if (count === null || count === undefined) return <span className="text-sm text-muted-foreground">—</span>;
  if (count > 0) {
    return (
      <Link
        href={`/ssh?user=${user.id}`}
        prefetch={false}
        className="text-sm whitespace-nowrap text-primary underline-offset-4 hover:underline"
      >
        {t("count", { count })}
      </Link>
    );
  }
  if (!canManage) return <span className="text-sm whitespace-nowrap text-muted-foreground">{t("none")}</span>;
  return (
    <Link
      href={`/ssh?user=${user.id}&add=1`}
      prefetch={false}
      className="inline-flex items-center gap-1 text-sm whitespace-nowrap text-primary underline-offset-4 hover:underline"
    >
      <Plus className="size-3.5" aria-hidden />
      {t("add")}
    </Link>
  );
}
