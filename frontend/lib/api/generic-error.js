// For plain functions that can't call useTranslations; the app shell sets these on mount.
let message = "Something went wrong";

export function setGenericErrorMessage(next) {
  if (typeof next === "string" && next.trim()) message = next;
}

export function genericErrorMessage() {
  return message;
}

let rateLimited = "Too many requests. Wait a moment and try again.";

export function setRateLimitedMessage(next) {
  if (typeof next === "string" && next.trim()) rateLimited = next;
}

export function rateLimitedMessage() {
  return rateLimited;
}

let noAnswer =
  "The server didn't reply in time. Reload the page to see if it worked.";

export function setNoAnswerMessage(next) {
  if (typeof next === "string" && next.trim()) noAnswer = next;
}

export function noAnswerMessage() {
  return noAnswer;
}

let serverRestarting = "The server is restarting a service. Try again in a moment.";

export function setServerRestartingMessage(next) {
  if (typeof next === "string" && next.trim()) serverRestarting = next;
}

export function serverRestartingMessage() {
  return serverRestarting;
}

let offline = "Could not reach the server. Check your connection and try again.";

export function setOfflineMessage(next) {
  if (typeof next === "string" && next.trim()) offline = next;
}

export function offlineMessage() {
  return offline;
}
