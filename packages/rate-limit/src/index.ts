/**
 * Every brake Nouride puts on what a caller does: `rateLimiter` for how often (a sign-in, a webhook, a chat sender),
 * `backoff` for how fast wrong guesses at a secret may come. Nothing outside this package counts attempts itself.
 */

export { backoff, type Backoff, type BackoffOptions } from "./backoff.ts";
export { rateLimiter, retryAfterSeconds, type RateLimiter, type RateLimiterOptions, type RateLimitKeys, type RateLimitRule, type RateLimitSubject, type RateLimitVerdict } from "./limiter.ts";
