// Counts tries, in memory only. A key is a keyed hash of the address or email, made with a secret that
// lives only as long as this process: the address itself is never kept, and nothing here reaches the disk.
import { createHmac, randomBytes } from 'node:crypto';

// Past this many live keys new callers are asked to wait, so a flood cannot fill the memory.
const MAX_KEYS = 500000;

export function createLimiter({ now = Date.now } = {}) {
  const secret = randomBytes(32);
  const hits = new Map();
  let calls = 0;

  const keyOf = (kind, value) => createHmac('sha256', secret).update(`${kind}\n${value}`).digest('base64');

  function forgetOld(t) {
    for (const [key, entry] of hits) if (entry.until <= t) hits.delete(key);
  }

  return {
    /**
     * Counts one try of `kind` by `value`. Gives 0 when it may go on, or the seconds to wait
     * once `limit` tries were made within `windowMs`.
     */
    hit(kind, value, limit, windowMs) {
      const t = now();
      if (++calls % 1000 === 0 || hits.size >= MAX_KEYS) forgetOld(t);
      const key = keyOf(kind, value);
      let entry = hits.get(key);
      if (!entry || entry.until <= t) {
        if (hits.size >= MAX_KEYS) return 60;
        entry = { count: 0, until: t + windowMs };
        hits.set(key, entry);
      }
      if (entry.count >= limit) return Math.max(1, Math.ceil((entry.until - t) / 1000));
      entry.count++;
      return 0;
    },
    size: () => hits.size,
  };
}
