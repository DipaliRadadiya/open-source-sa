// Where the web server's config test points: nginx "in /path/site.conf:12", Apache
// "Syntax error on line 12 of /path/site.conf". Matched against the files being edited by
// full path, else by file name (the test may run on a copy in another folder).
const PATTERNS = [
  /(\/[^\s:"']+):(\d+)/g,
  /line (\d+) of (\/[^\s:"']+)/gi,
  // The panel's own refusal: "shop.conf line 37: including other files is not allowed here".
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

// The test prints warnings about every site on the server; the lines that refused this one are
// the errors. With none recognised, the whole output stays.
const ERROR_LINE = /\[(emerg|alert|crit|error)\]|syntax error|\berror\b|invalid|unknown|not allowed|test failed/i;

export function errorOutput(output) {
  const text = String(output ?? "");
  const errors = text.split("\n").filter((line) => ERROR_LINE.test(line) && !/\[warn\]/i.test(line));
  return errors.length ? errors.join("\n") : text;
}
