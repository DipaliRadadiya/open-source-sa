import { Check, CircleAlert, Dot } from "lucide-react";
import { cn } from "@/lib/utils";

// Dialog copy written one point per line: "+ " kept/safe, "! " risk, "- " (or nothing) what happens.
// One translation string per message; the prefixes are the same in every language.
const KINDS = {
  "+": { icon: Check, className: "text-success" },
  "!": { icon: CircleAlert, className: "text-destructive" },
  "-": { icon: Dot, className: "text-muted-foreground" },
};

export function parsePoints(text) {
  return String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const kind = KINDS[line[0]] && line[1] === " " ? line[0] : "-";
      return { kind, text: line[1] === " " && KINDS[line[0]] ? line.slice(2) : line };
    });
}

export function isPointText(text) {
  return typeof text === "string" && text.includes("\n");
}

export function PointList({ text, className, ...props }) {
  return (
    <ul className={cn("space-y-1.5", className)} {...props}>
      {parsePoints(text).map(({ kind, text: line }, index) => {
        const { icon: Icon, className: tone } = KINDS[kind];
        return (
          <li key={index} className="flex items-start gap-2">
            <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden />
            <span className={kind === "!" ? "font-medium text-foreground" : undefined}>{line}</span>
          </li>
        );
      })}
    </ul>
  );
}
