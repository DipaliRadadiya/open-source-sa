// Any origin works here: it only shows whether the value stays on the site it is resolved against.
const HERE = "https://panel.invalid";

// Only same-site paths starting with a single /, to prevent open redirects.
export function safeNext(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  // Browsers read "\" as "/" and drop tabs and line breaks, so "/\evil.com" leaves the site.
  if (/[\\\p{Cc}]/u.test(value)) return null;
  if (!URL.canParse(value, HERE)) return null;
  const url = new URL(value, HERE);
  // "/x/..//evil.com" stays here, but its path alone, "//evil.com", is another site.
  if (url.origin !== HERE || url.pathname.startsWith("//")) return null;
  if (/^\/(login|register|setup|magic-login)\b/.test(value)) return null;

  return value;
}
