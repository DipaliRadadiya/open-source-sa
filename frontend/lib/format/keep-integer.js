// Only -1 means unlimited. Keep a lone minus while the user is typing it.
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
