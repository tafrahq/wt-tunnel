/** The `code` of a Node system error (`EEXIST`, `EADDRINUSE`, ...), if it has one. */
const errorCode = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

export { errorCode };
