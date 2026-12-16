/**
 * The environment a child process of the block runs in.
 *
 * The block's own job exports WORA_OS_DB pointing at the live store, so every child inherited
 * it - and one of those children was the health producer, whose test suite then opened the live
 * database and took writer leases on it. On 16 December that produced fifteen "reproduced"
 * failures in files that pass everywhere else, and three of them named the block itself as the
 * lease holder.
 *
 * A child that needs the store now asks for it; a child that does not gets an environment
 * without it, so the next child someone adds inherits nothing.
 */
export const STORE_ENV_KEYS = ['WORA_OS_DB', 'WORA_OS_ROLE', 'WORA_WORKSPACE', 'WORA_WORKSPACE_ID', 'WORA_OS_WORKSPACE_ID'];

export function childEnv(extra: Record<string, string> = {}, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const scrubbed: NodeJS.ProcessEnv = { ...base };
  for (const key of STORE_ENV_KEYS) delete scrubbed[key];
  return { ...scrubbed, ...extra };
}
