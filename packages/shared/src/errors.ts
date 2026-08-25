/**
 * Application error with an HTTP status and machine-readable code.
 * The API's error handler maps these to the standard error body;
 * anything else becomes a generic 500 (and is logged with a stack).
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const badRequest = (msg: string, details?: unknown) =>
  new AppError(400, 'BAD_REQUEST', msg, details)

export const unauthorized = (msg = 'authentication required') =>
  new AppError(401, 'UNAUTHORIZED', msg)

export const forbidden = (msg = 'access denied') => new AppError(403, 'FORBIDDEN', msg)

export const notFound = (msg = 'resource not found') => new AppError(404, 'NOT_FOUND', msg)

export const conflict = (msg: string, details?: unknown) =>
  new AppError(409, 'CONFLICT', msg, details)

export const tooManyRequests = (retryAfterSeconds: number) =>
  new AppError(429, 'RATE_LIMITED', `rate limit exceeded, retry after ${retryAfterSeconds}s`)
