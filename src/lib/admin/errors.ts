/** Shared admin API error type with no Next.js/server-only imports. */
export class AdminError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number = 400,
    readonly code: string = "BAD_REQUEST",
  ) {
    super(message);
    this.name = "AdminError";
  }
}
