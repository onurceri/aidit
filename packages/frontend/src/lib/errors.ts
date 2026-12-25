import { ApiError } from '../api/client';

/** True for a stale-write 409, as opposed to e.g. a duplicate server name. */
export function isConflictError(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  const message = err.message.toLowerCase();
  if (message.includes('already exists')) return false;
  const code = err.code.toLowerCase();
  if (code.includes('conflict') || code.includes('stale')) return true;
  return /(modified|changed|stale|conflict|expected path)/.test(message);
}
