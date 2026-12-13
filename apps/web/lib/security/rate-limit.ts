interface BucketEntry {
  count: number;
  resetAtMs: number;
}

const memoryBuckets = new Map<string, BucketEntry>();

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

export function checkSlidingRateLimit(params: {
  key: string;
  limit: number;
  windowMs?: number;
}): RateLimitDecision {
  const windowMs = params.windowMs ?? 60_000;
  const now = Date.now();

  if (memoryBuckets.size > 5000) {
    for (const [k, v] of memoryBuckets.entries()) {
      if (v.resetAtMs <= now) {
        memoryBuckets.delete(k);
      }
    }
  }

  const existing = memoryBuckets.get(params.key);
  if (!existing || existing.resetAtMs <= now) {
    const entry: BucketEntry = { count: 1, resetAtMs: now + windowMs };
    memoryBuckets.set(params.key, entry);
    return {
      allowed: true,
      remaining: Math.max(0, params.limit - 1),
      resetAtMs: entry.resetAtMs,
    };
  }

  if (existing.count >= params.limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAtMs: existing.resetAtMs,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, params.limit - existing.count),
    resetAtMs: existing.resetAtMs,
  };
}
