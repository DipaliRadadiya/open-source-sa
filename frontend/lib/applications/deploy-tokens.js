import { phpVersionShown } from "./php-version-shown.js";

// {php} and the {PHP84}-style aliases name a PHP binary: offering them on a Node or static app
// (a MERN server has no PHP sites at all) suggests a command that cannot be what the user wants.
const PHP_TOKEN = /^\{(php|PHP\d+)\}$/;

export function deployTokens(placeholders, application) {
  const tokens = Array.isArray(placeholders) ? placeholders : [];
  return phpVersionShown(application) ? tokens : tokens.filter((token) => !PHP_TOKEN.test(token));
}
