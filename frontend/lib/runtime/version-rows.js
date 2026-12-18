export function rowGrid(runtime, withSupport) {
  if (runtime === "node") {
    return withSupport
      ? "@3xl/versions:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_fit-content(20rem)]"
      : "@3xl/versions:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_fit-content(20rem)]";
  }
  return withSupport
    ? "@3xl/versions:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_fit-content(20rem)]"
    : "@3xl/versions:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_fit-content(20rem)]";
}

export const SUBGRID = "@3xl/versions:col-span-full @3xl/versions:grid @3xl/versions:grid-cols-subgrid";

// Below the table width each version is a Central-style card (Krishna, 17 Dec): the name and its
// actions on one line, then the facts in framed cells, two a row from 24rem (an odd last one fills
// its row). The name takes over half the first line, so the facts always start on a new one. Every class is @max-3xl, so the table above it is untouched.
export const CARD_LIST = "@max-3xl/versions:space-y-3 @max-3xl/versions:divide-y-0 @max-3xl/versions:p-4";
export const CARD_ITEM =
  "@max-3xl/versions:overflow-hidden @max-3xl/versions:rounded-2xl @max-3xl/versions:border @max-3xl/versions:bg-card @max-3xl/versions:p-0 @max-3xl/versions:shadow-sm";
export const CARD_BODY = "@max-3xl/versions:-mr-px @max-3xl/versions:flex @max-3xl/versions:flex-wrap @max-3xl/versions:gap-0";
export const CARD_NAME = "@max-3xl/versions:min-w-0 @max-3xl/versions:grow @max-3xl/versions:basis-[51%] @max-3xl/versions:px-4 @max-3xl/versions:py-3";
export const CARD_ACTIONS = "@max-3xl/versions:ms-auto @max-3xl/versions:px-4 @max-3xl/versions:py-3";
export const CARD_NOTES = "@max-3xl/versions:mt-0 @max-3xl/versions:px-4 @max-3xl/versions:pb-3";
