import { LockOpen } from "lucide-react";
import { RowAction } from "@/components/data-table/row-actions";
import { Badge } from "@/components/ui/badge";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { BanAge } from "@/components/fail2ban/banned-card";

// Central's ban card (Krishna, 17 Dec): the address with its jail and Unban on one line, then Banned
// and Time left in the framed fact cells. Two a row where they fit. Unban is hidden without manage.
export function BannedCards({ data, canManage, onRequestUnban, unbanning, t, renderExpiry }) {
  return (
    <CardList>
      {data.map((ban) => (
        <CardListItem key={`${ban.jail}-${ban.ip}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium [overflow-wrap:anywhere]">{ban.ip}</span>
              <Badge variant="outline" className="max-w-full font-normal break-all whitespace-normal">
                {ban.jail}
              </Badge>
            </div>
            {canManage ? (
              <RowAction
                icon={LockOpen}
                label={`${t("banned.unban")} ${ban.ip}`}
                className="shrink-0"
                busy={unbanning === ban.ip}
                onClick={() => onRequestUnban(ban)}
              />
            ) : null}
          </div>
          <CardFactCells
            items={[
              { key: "since", label: t("banned.since"), children: ban.banned_at ? <BanAge ban={ban} /> : "—" },
              { key: "left", label: t("banned.timeLeft"), children: renderExpiry(ban) },
            ]}
          />
        </CardListItem>
      ))}
    </CardList>
  );
}
