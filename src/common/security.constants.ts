/** bcrypt cost factor for all password hashing (employee create/update, seed). */
export const BCRYPT_ROUNDS = 12;

/**
 * A tenant in one of these states is treated as gone: it cannot sign in or
 * refresh, and publishes nothing on the public portfolio.
 */
export const BLOCKED_SUBSCRIPTION_STATUSES: ReadonlySet<string> = new Set([
  'SUSPENDED',
  'CANCELLED',
]);
