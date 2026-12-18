import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { DENIED } from "@/components/ui/reason-tooltip";

// Why a menu item is disabled: a tooltip where there is hover, the sentence itself under the item
// on touch screens, where a tooltip never opens.
export function MenuItemHint({ hint, side = "left", children }) {
  if (hint === DENIED) return null;
  if (!hint) return children;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="block">{children}</span>
        </TooltipTrigger>
        <TooltipContent side={side} className="[@media(hover:none)]:hidden">{hint}</TooltipContent>
      </Tooltip>
      <p className="hidden max-w-64 px-2 pb-1.5 pl-8 text-xs leading-snug whitespace-normal text-muted-foreground [@media(hover:none)]:block">
        {hint}
      </p>
    </>
  );
}
