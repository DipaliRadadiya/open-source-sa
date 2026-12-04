// Typing filter for number boxes: only digits get in (type="number" lets e, -, . and + through).
// With `negative`, a leading minus is kept only as the start of -1 ("no limit"),
// so "-5" becomes 5 rather than a hidden -1.
export function minusOne(text) {
  if (!text.startsWith("-")) return null;
  const digits = text.slice(1).replace(/\D/g, "");
  if (digits === "") return "-";
  return digits.startsWith("1") ? "-1" : null;
}

export function keepInteger(value, { negative = false } = {}) {
  const text = String(value ?? "").trimStart();
  return (negative && minusOne(text)) || text.replace(/\D/g, "");
}
