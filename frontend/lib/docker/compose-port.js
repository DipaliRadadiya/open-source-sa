export function isComposePortFailure(reason) {
  return reason === "compose_port_missing" || reason === "compose_port_ambiguous";
}
