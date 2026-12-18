import { PendingSwitch } from "@/components/ui/pending-switch";
import { ReasonTooltip, readOnlyReason } from "@/components/ui/reason-tooltip";
import {
  CardFactCells,
  CardList,
  CardListItem,
} from "@/components/data-table/card-list";
import {
  RuleName,
  ActionBadge,
  PortProtocol,
  SourceText,
  RuleRowMenu,
  ProtectedTag,
  isLockedOn,
  protectedReasonFor,
} from "@/components/firewall/rule-parts";

export function RulesCards({
  rules,
  enabled,
  canManage,
  pending = [],
  onDelete,
  onToggle,
  shownEnabled,
  onRename,
  labels,
}) {
  return (
    // The name with its menu on one line, then Action, Port, Source and its on/off switch (or
    // Protected) in the framed fact cells, as on Central.
    <CardList className="sm:grid-cols-1">
      {rules.map((rule) => (
        <CardListItem key={rule.id}>
          <div className="-my-1 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <RuleName rule={rule} muted={!enabled} labels={labels} />
            </div>
            <div className="-me-2 flex shrink-0 items-center">
              <RuleRowMenu
                rule={rule}
                enabled={enabled}
                canManage={canManage}
                pending={pending.includes(rule.id)}
                onDelete={onDelete}
                onRename={onRename}
                deletable={!isLockedOn(rule, shownEnabled(rule))}
                labels={labels}
              />
            </div>
          </div>

          <CardFactCells
            items={[
              {
                key: "action",
                label: labels.actionColumn,
                children: <ActionBadge rule={rule} labels={labels} />,
              },
              {
                key: "port",
                label: labels.portColumn,
                children: <PortProtocol rule={rule} labels={labels} />,
              },
              {
                key: "source",
                label: labels.sourceColumn,
                children: <SourceText rule={rule} labels={labels} />,
              },
              {
                key: "state",
                label: labels.stateColumn,
                children: (
                  <div className="flex items-center">
                    {isLockedOn(rule, shownEnabled(rule)) ? (
                      <ProtectedTag labels={labels} />
                    ) : (
                      <>
                        <ReasonTooltip
                          reason={readOnlyReason(
                            protectedReasonFor({
                              rule,
                              enabled,
                              canManage,
                              labels,
                              turningOff: shownEnabled(rule),
                            }),
                          )}
                        >
                          <PendingSwitch
                            readOnly={!canManage}
                            checked={shownEnabled(rule)}
                            pending={pending.includes(rule.id)}
                            onCheckedChange={() => onToggle(rule)}
                            disabled={Boolean(
                              protectedReasonFor({
                                rule,
                                enabled,
                                canManage,
                                labels,
                                turningOff: shownEnabled(rule),
                              }),
                            )}
                            aria-label={labels.toggle}
                          />
                        </ReasonTooltip>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </CardListItem>
      ))}
    </CardList>
  );
}
