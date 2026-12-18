// Catch this before the production error boundary strips the details.
export class PanelUnavailableError extends Error {
  constructor(source) {
    super(`${source} responded 503`);
    this.name = "PanelUnavailableError";
  }
}

export function isPanelUnavailable(error) {
  return error instanceof PanelUnavailableError || error?.name === "PanelUnavailableError";
}
