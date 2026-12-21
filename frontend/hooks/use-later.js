import { useEffect, useState } from "react";

const isPromise = (source) => typeof source?.then === "function";

// Lets a page send slow, secondary data as a promise: the fallback shows until it arrives,
// and the previous answer stays while a refresh is on its way.
export function useLater(source, fallback) {
  const [value, setValue] = useState(fallback);

  useEffect(() => {
    if (!isPromise(source)) return undefined;
    let live = true;
    source.then((answer) => live && setValue(answer), () => {});
    return () => {
      live = false;
    };
  }, [source]);

  return isPromise(source) ? value : (source ?? fallback);
}
