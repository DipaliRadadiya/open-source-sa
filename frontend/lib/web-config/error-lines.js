// Fall back to the file name because the config test may run on a temporary copy.
const PATTERNS = [
  /(\/[^\s:"']+):(\d+)/g,
  /line (\d+) of (\/[^\s:"']+)/gi,
  // Panel validation reports the file name without a path.
  /([\w.-]+\.conf) line (\d+)/g,
];

export function errorLocations(output, files) {
  const found = [];
  const seen = new Set();
  const text = String(output ?? "");
  for (const [index, pattern] of PATTERNS.entries()) {
    for (const match of text.matchAll(pattern)) {
      const path = index === 1 ? match[2] : match[1];
      const line = Number(index === 1 ? match[1] : match[2]);
      const name = path.split("/").pop();
      const file = files.find((f) => f.path === path) ?? files.find((f) => f.name === name);
      if (!file || !line) continue;
      const key = `${file.path}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ path: file.path, name: file.name, line });
    }
  }
  return found;
}

// Config tests also print warnings for unrelated sites.
const ERROR_LINE = /\[(emerg|alert|crit|error)\]|syntax error|\berror\b|invalid|unknown|not allowed|test failed/i;

export function errorOutput(output) {
  const text = String(output ?? "");
  const errors = text.split("\n").filter((line) => ERROR_LINE.test(line) && !/\[warn\]/i.test(line));
  return errors.length ? errors.join("\n") : text;
}
