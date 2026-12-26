export class SafeWriteError extends Error {
  constructor(
    message: string,
    public statusCode: number = 500,
  ) {
    super(message);
    this.name = 'SafeWriteError';
  }
}

/** A recorded operation that could not be prepared, or stopped before it was complete. */
export class OperationError extends SafeWriteError {
  constructor(
    message: string,
    statusCode: number,
    public code: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message, statusCode);
    this.name = 'OperationError';
  }
}
