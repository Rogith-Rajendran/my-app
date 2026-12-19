const buckets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of buckets) if (value.until < now) buckets.delete(key);
}, 60_000).unref();

export function rateLimit({ windowMs = 60_000, max = 30, keyPrefix = 'api', skipSuccessfulRequests = false } = {}) {
  return (req, res, next) => {
    const key = `${keyPrefix}:${req.ip}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= now) bucket = { count: 0, until: now + windowMs };
    bucket.count += 1;
    buckets.set(key, bucket);
    if (bucket.count > max) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((bucket.until - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    }
    if (skipSuccessfulRequests) {
      const tracked = bucket;
      res.once('finish', () => {
        if (res.statusCode < 400 && tracked.count > 0) tracked.count -= 1;
      });
    }
    next();
  };
}
