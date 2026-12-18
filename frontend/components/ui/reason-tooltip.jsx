import { createContext, useContext, useEffect, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const DisabledReasonContext = createContext(null);

export const DENIED = "__denied__";

export function readOnlyReason(reason) {
  return reason === DENIED ? null : reason;
}

export function useDisabledReason() {
  return useContext(DisabledReasonContext);
}

// A denied button is hidden, but read-only controls still show their values.
export function DisabledReasonProvider({ reason, denied = false, children }) {
  return (
    <DisabledReasonContext.Provider
      value={denied ? { reason: null, handled: false, denied: true } : reason ? { reason, handled: false } : null}
    >
      {children}
    </DisabledReasonContext.Provider>
  );
}

// The wrapper handles pointer events because disabled buttons can't.
export function ReasonTooltip({ reason, children, className = "inline-flex" }) {
  const coarse = useCoarsePointer();
  const [open, setOpen] = useState(false);

  if (reason === DENIED) return null;
  if (!reason) return children;

  const content = coarse ? (
    <Popover open={open} onOpenChange={setOpen}>
      {/* A Radix trigger would add invalid ARIA attributes to the plain span. */}
      <PopoverAnchor asChild>
        <span
          tabIndex={0}
          className={className}
          onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            setOpen((was) => !was);
          }}
        >
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent side="top" className="w-auto max-w-60 px-3 py-2 text-sm">
        {reason}
      </PopoverContent>
    </Popover>
  ) : (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={className}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-60">{reason}</TooltipContent>
    </Tooltip>
  );

  return (
    <DisabledReasonContext.Provider value={{ reason, handled: true }}>
      {content}
    </DisabledReasonContext.Provider>
  );
}

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(hover: none)");
    const sync = () => setCoarse(query.matches);

    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return coarse;
}
