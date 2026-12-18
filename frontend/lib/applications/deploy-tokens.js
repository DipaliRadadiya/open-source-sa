import { phpVersionShown } from "./php-version-shown.js";

// These placeholders require a PHP binary, which Node and static sites may not have.
const PHP_TOKEN = /^\{(php|PHP\d+)\}$/;

export function deployTokens(placeholders, application) {
  const tokens = Array.isArray(placeholders) ? placeholders : [];
  return phpVersionShown(application) ? tokens : tokens.filter((token) => !PHP_TOKEN.test(token));
}
