# Distributed Rate Limiter

[![Node.js](https://img.shields.io/badge/Node.js-20_LTS-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white)](https://expressjs.com)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io)
[![ioredis](https://img.shields.io/badge/ioredis-5.x-DC382D?logo=redis&logoColor=white)](https://github.com/redis/ioredis)
[![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)](https://docs.docker.com/compose)
[![Jest](https://img.shields.io/badge/Jest-29-C21325?logo=jest&logoColor=white)](https://jestjs.io)
[![Prometheus](https://img.shields.io/badge/Prometheus-metrics-E6522C?logo=prometheus&logoColor=white)](https://prometheus.io)

---

## Overview

This is a production-grade HTTP rate limiter built as a Node.js service. The core design question it answers is: **how do you enforce rate limits correctly when you have more than one running instance of your service?**

In-memory rate limiters break the moment you scale horizontally. Each instance keeps its own counter, and a user can send N×limit requests before any single instance rejects them. The fix is straightforward: move all rate-limit state into Redis (a single shared source of truth) and make every check-and-update operation atomic using a Redis Lua script. This project does exactly that — three algorithms, three Lua scripts, one consistent approach.

A secondary concern this project addresses is **clock drift across instances**. If each Node.js server supplies its own `Date.now()` to Redis, instances with slightly different clocks will disagree about which requests fall inside a sliding window. The solution is to call `redis.TIME` inside the Lua script itself, so every decision is governed by Redis's single clock, not each app server's.

---

## Architecture

```
                        ┌─────────────────────┐
                        │    Load Balancer     │
                        └─────────┬───────────┘
                                  │
               ┌──────────────────┴──────────────────┐
               │                                      │
    ┌──────────▼────────┐                ┌────────────▼──────────┐
    │   App Instance A  │                │   App Instance B       │
    │                   │                │                        │
    │  Express          │                │  Express               │
    │  ┌─────────────┐  │                │  ┌─────────────┐       │
    │  │Rate Limit   │  │                │  │Rate Limit   │       │
    │  │Middleware   │  │                │  │Middleware   │       │
    │  └──────┬──────┘  │                │  └──────┬──────┘       │
    │         │         │                │         │              │
    │  ┌──────▼──────┐  │                │  ┌──────▼──────┐       │
    │  │RateLimiter  │  │                │  │RateLimiter  │       │
    │  │Service      │  │                │  │Service      │       │
    │  │(dry-run →   │  │                │  │(dry-run →   │       │
    │  │ commit)     │  │                │  │ commit)     │       │
    │  └──────┬──────┘  │                │  └──────┬──────┘       │
    │         │  Strategy│               │         │  Strategy    │
    │  ┌──────▼──────┐  │                │  ┌──────▼──────┐       │
    │  │Lua EVAL     │  │                │  │Lua EVAL     │       │
    │  │(atomic)     │  │                │  │(atomic)     │       │
    └──┴──────┬───────┴──┘                └──┴──────┬──────┴───────┘
              │                                      │
              └──────────────┬───────────────────────┘
                             │  same Redis keyspace
                    ┌────────▼────────┐
                    │     Redis 7     │
                    │  rl:user:...    │
                    │  rl:global:...  │
                    │  rl:endpoint:.. │
                    └─────────────────┘
```

**Request flow:**
1. Request arrives at Express
2. Middleware extracts `X-User-Id` and `X-API-Key` from headers
3. `RuleResolver` finds all rules applicable to this request (global + user + endpoint)
4. `RateLimiterService` runs **two-phase evaluation**:
   - **Phase 1 (dry-run):** checks all rules atomically, mutates nothing — if any rule would reject, returns 429 immediately with no Redis state touched
   - **Phase 2 (commit):** only reached when all rules pass — atomically records the request against each rule
5. `X-RateLimit-*` and `Retry-After` headers are set on every response

---

## Algorithms

| Algorithm | Memory | Accuracy | Burst behavior | When to use |
|---|---|---|---|---|
| **Sliding Window Log** | O(N) — stores every request timestamp | ✅ Exact — no boundary artifact | No burst above limit | Per-user / per-key limits where precision matters |
| **Fixed Window Counter** | O(1) — single integer per window | ⚠️ Up to 2× burst at window boundary | Bursty at window reset | Global ceilings, hourly quotas where small boundary spikes are acceptable |
| **Token Bucket** | O(1) — hash with 3 fields | ✅ Smooth continuous rate | ✅ Configurable burst above steady rate | Endpoints needing burst tolerance (e.g. API calls that naturally cluster) |

**The boundary burst problem with fixed window**, illustrated:
```
Window boundary at t=60s
t=59s: 100 requests in     → 100/100 used, window resets at t=60s
t=61s: 100 requests in     → fresh window, all 100 allowed
In 2 seconds: 200 requests allowed when limit is 100/min
```
Fixed window is still useful — the 2× burst is bounded, predictable, and acceptable for global safety limits. For user-level limits where fairness matters, use sliding window log.

---

## Configuration

```yaml
redis:
  host: localhost          # overridden by REDIS_HOST env var
  port: 6379               # overridden by REDIS_PORT env var

rateLimiter:
  globalFallbackPolicy: FAIL_OPEN   # FAIL_OPEN | FAIL_CLOSED

  rules:
    - id: global-ceiling             # unique identifier, used in Redis keys
      scope: global                  # global | user | api_key | endpoint
      strategy: fixedWindowCounter   # slidingWindowLog | fixedWindowCounter | tokenBucket
      limitRequests: 10000           # max requests allowed per window
      windowSeconds: 60              # window size in seconds

    - id: user-per-minute
      scope: user                    # applies only when X-User-Id header is present
      strategy: slidingWindowLog
      limitRequests: 100
      windowSeconds: 60

    - id: api-key-hourly
      scope: api_key                 # applies only when X-API-Key header is present
      strategy: fixedWindowCounter
      limitRequests: 5000
      windowSeconds: 3600

    - id: endpoint-payments
      scope: endpoint                # applies only to the specified path
      strategy: tokenBucket
      limitRequests: 20              # steady-state refill rate per window
      windowSeconds: 1
      burstCapacity: 30              # max tokens in the bucket (burst ceiling)
      endpoint: /api/payments
      fallbackPolicy: FAIL_CLOSED    # override global policy for this rule
```

**Field reference:**

| Field | Values | Description |
|---|---|---|
| `scope` | `global`, `user`, `api_key`, `endpoint` | What dimension this rule limits |
| `strategy` | `slidingWindowLog`, `fixedWindowCounter`, `tokenBucket` | Which algorithm to use |
| `limitRequests` | integer | Max requests allowed in the window |
| `windowSeconds` | integer | Window duration in seconds |
| `burstCapacity` | integer (tokenBucket only) | Max bucket size; defaults to `limitRequests` |
| `endpoint` | string (endpoint scope only) | Exact path this rule applies to |
| `fallbackPolicy` | `FAIL_OPEN`, `FAIL_CLOSED` | What to do if Redis is unreachable |

**`fallbackPolicy` per-rule rationale:** a single global policy is wrong because different endpoints have different risk profiles. `FAIL_OPEN` on a catalog endpoint during a Redis outage means unthrottled reads — acceptable. `FAIL_OPEN` on a payments endpoint means unlimited payment attempts during an outage — unacceptable. This is why each rule can override the global default.

---

## API Reference

### `GET /health`

No rate limiting. Returns service status.

```bash
curl http://localhost:3000/health
```

```json
{ "status": "ok", "timestamp": "2024-01-15T10:00:00.000Z" }
```

### `GET /metrics`

Prometheus-compatible metrics. No rate limiting.

```bash
curl http://localhost:3000/metrics
```

### `POST /check-limit`

Directly tests the rate limiter with the given identity. Useful for testing and local validation. Not subject to rate-limit middleware.

```bash
curl -s -X POST http://localhost:3000/check-limit \
  -H "Content-Type: application/json" \
  -d '{"userId": "u-42", "endpoint": "/api/catalog"}' | jq
```

**Request body:**
```json
{
  "userId":   "u-42",
  "apiKey":   "ak-abc",
  "endpoint": "/api/payments"
}
```

**Response (200 — allowed):**
```json
{
  "allowed":       true,
  "remaining":     49,
  "limit":         50,
  "retryAfterMs":  0,
  "retryAfterSec": 0,
  "headers": {
    "X-RateLimit-Limit":     "50",
    "X-RateLimit-Remaining": "49"
  }
}
```

**Response (429 — rejected):**
```json
{
  "allowed":       false,
  "remaining":     0,
  "limit":         50,
  "retryAfterMs":  45000,
  "retryAfterSec": 45,
  "headers": {
    "X-RateLimit-Limit":     "50",
    "X-RateLimit-Remaining": "0",
    "Retry-After":           "45"
  }
}
```

### `GET /api/ping` — rate-limited example endpoint

Demonstrates the middleware working end-to-end. Send `X-User-Id` and/or `X-API-Key` headers to trigger user/API-key rules.

```bash
curl -i -H "X-User-Id: u-42" http://localhost:3000/api/ping
```

**Response headers on every request:**
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 99
```

**On rejection:**
```
HTTP/1.1 429 Too Many Requests
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 0
Retry-After: 42
```

---

## How Distributed Correctness Is Achieved

### Problem: in-process state doesn't scale

A counter stored in `Map` or a plain JavaScript variable is local to one Node.js process. With two app instances behind a load balancer:

```
Instance A: counter = 49 → allow → counter = 50
Instance B: counter = 49 → allow → counter = 50  (hasn't seen A's increment yet)
Result: 51 allowed when limit is 50
```

### Fix 1: Redis as shared state

All rate-limit counters, sorted sets (sliding window), and hash buckets (token bucket) live in Redis, not in the app. Both instances read and write the same keys. State is shared by definition.

### Fix 2: Lua atomicity eliminates the read-modify-write race

Even with shared Redis state, a two-round-trip approach still races:

```
Instance A: GET key → 49
Instance B: GET key → 49      (before A has written)
Instance A: INCR key → 50
Instance B: INCR key → 51     (both saw 49, both allowed)
```

The fix is to put the entire check-and-update inside a single Redis Lua script executed with `EVAL`. Redis runs Lua scripts atomically — no other command can execute between lines of a Lua script. Both instances' EVAL calls will be serialized by Redis:

```lua
local count = tonumber(redis.call('ZCARD', key))
if count < limit then
  redis.call('ZADD', key, score, member)   -- check and write in one atomic block
  return {1, limit - count - 1, 0}
end
return {0, 0, retryAfterMs}
```

### Fix 3: Redis TIME for clock consistency

Even with Lua atomicity, there's a subtler problem: if each app server passes its own `Date.now()` as an ARGV to the Lua script, and the servers have even slightly different clocks (common in real deployments), they'll compute different window boundaries for the same physical moment.

The fix: call `redis.call('TIME')` *inside* the Lua script. Node supplies no timestamp. Every window calculation is made with Redis's single authoritative clock, so all instances always agree on which requests fall inside a window.

```lua
local t     = redis.call('TIME')             -- Redis's clock, not the app's
local nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
```

### Why Lua atomicity matters even more in Node than in Java

Node.js is single-threaded, so you might think there's no concurrency problem. But Node is *asynchronous* — many request handlers run concurrently, suspended at `await` points:

```
Handler A: const c = await redis.get(key)   ← suspends
Handler B: const c = await redis.get(key)   ← runs while A is suspended, reads same value
Handler A: if (c < limit) await redis.incr(key)   ← writes
Handler B: if (c < limit) await redis.incr(key)   ← also writes: race condition
```

In Java you could (incorrectly) reach for `synchronized` or a lock to prevent this. In Node there's no in-process primitive that fixes this race, because the race is between async operations, not between threads sharing memory. Lua atomicity at the Redis level is the only correct fix in either language.

---

## Load Testing

> **To see actual measured numbers, start the service and run:**
> ```bash
> docker compose up -d
> npm run bench
> ```

### Correctness check

The benchmark fires `CONCURRENCY` requests simultaneously using `Promise.all` (maximizes async interleaving — the Node equivalent of a Java `CountDownLatch` start gun):

```bash
npm run bench
# or with custom parameters:
CONCURRENCY=500 BENCH_LIMIT=100 npm run bench
```

Expected output shape (numbers are from your machine — run the script to generate them):

```
[correctness] firing 200 concurrent requests, limit = 100
  total requests : 200
  allowed        : 100        ← never exceeds BENCH_LIMIT
  rejected       : 100
  over-allowed   : 0          ← must always be 0
  status         : ✓ PASS
```

### Distributed correctness (two instances)

```bash
# Terminal 1: start first instance
PORT=3000 npm start

# Terminal 2: start second instance (shares the same Redis)
PORT=3001 npm start

# Terminal 3: benchmark both simultaneously
CONCURRENCY=200 BENCH_LIMIT=100 BASE_URL=http://localhost:3000 npm run bench &
CONCURRENCY=200 BENCH_LIMIT=100 BASE_URL=http://localhost:3001 npm run bench &
wait
# combined allowed across both runs must still be ≤ 100
```

If rate-limit state were per-instance memory, each instance would count to 100 independently and the combined total would be 200. With Redis shared state + Lua atomicity, the combined total across both instances respects the limit.

### Throughput benchmark

The script also runs an `autocannon` benchmark reporting requests/sec and p50/p99 latency. To reproduce:

```bash
docker compose up -d
npm install
npm run bench
```

The `/check-limit` endpoint exercises the full rate-limit path (resolve rules → dry-run Lua eval → commit Lua eval → response). Latency is dominated by the Redis round-trip rather than Node.js CPU.

To benchmark with two instances sharing Redis:

```bash
# in docker-compose.yml, scale the app service:
docker compose up -d --scale app=2
# then run bench against each mapped port
```

---

## Running Locally

### One-command start

```bash
git clone https://github.com/Bhupender942/Rate_Limiter
cd Rate_Limiter
docker compose up --build
```

Service: `http://localhost:3000`
Redis: `localhost:6379`

### Local dev (requires a running Redis)

```bash
npm install
redis-server &         # or: brew services start redis
npm run dev            # node --watch restarts on file changes
```

### Tests

```bash
npm run test:unit          # 22 unit tests, no Redis needed (~0.1s)
npm run test:concurrency   # requires Docker (Testcontainers pulls redis:7-alpine)
npm run test:integration   # requires Docker
npm run test:all           # all three suites, run serially
```

### Quick end-to-end smoke test

```bash
docker compose up -d

# Check health
curl http://localhost:3000/health

# Fire requests — watch remaining count drop
for i in $(seq 1 5); do
  curl -s -X POST http://localhost:3000/check-limit \
    -H "Content-Type: application/json" \
    -d '{"userId":"smoke-user","endpoint":"/api/ping"}' | jq '{allowed,remaining}'
done

# Check Prometheus metrics
curl -s http://localhost:3000/metrics | grep ratelimit_requests
```

---

## Design Decisions

### Two-phase dry-run → commit

When multiple rules apply (e.g., a user is subject to both `user-per-minute` and `global-ceiling`), a naive sequential approach mutates state as it goes. If the first rule allows and the second rejects, you've already consumed the user's quota from the first rule on a request that ultimately got rejected.

The fix: phase 1 checks all rules with `dryRun=true` — each Lua script reads but writes nothing. If any rule rejects, return 429 with zero Redis mutations. Only when all rules pass does phase 2 commit with `dryRun=false`.

**Known v1 limitation (TOCTOU):** between phase 1 completing and phase 2 committing, another concurrent request could consume the remaining capacity. Under high concurrency with many interacting rules, the combined allowed count can exceed the limit by a small amount. Each individual Lua script remains strictly atomic — the race is only in the multi-rule orchestration. A v2 fix would use a single combined Lua script across all rule keys, at the cost of significantly higher complexity.

### Per-rule fallback policy

A global FAIL_OPEN vs FAIL_CLOSED choice is a false binary because different endpoints have fundamentally different risk profiles. This service allows each rule to declare its own fallback, so a catalog endpoint can prefer availability (`FAIL_OPEN`) while a payments endpoint can prefer safety (`FAIL_CLOSED`) within the same running service.

### ioredis `defineCommand` over raw `eval()`

`defineCommand` registers the script once and uses `EVALSHA` (script hash) on subsequent calls rather than sending the full script text each time. Under high throughput this meaningfully reduces Redis CPU. It also gives each Lua invocation a typed function signature that prevents the common mistake of miscounting keys vs. args in a raw `redis.eval()` call.

### Redis TIME over app timestamps

Covered in "How distributed correctness is achieved" above. The short version: Redis is the one source of truth for both state and time. App servers supply no timestamps.

---

## Observability

Prometheus metrics at `GET /metrics`:

| Metric | Type | Labels |
|---|---|---|
| `ratelimit_requests_allowed_total` | Counter | `strategy`, `scope`, `rule_id` |
| `ratelimit_requests_rejected_total` | Counter | `strategy`, `scope`, `rule_id` |
| `ratelimit_redis_latency_seconds` | Histogram | `strategy` |
| `ratelimit_fallback_triggered_total` | Counter | `phase`, `policy` |

Default Node.js metrics (event loop lag, heap usage, GC) are also included via `prom-client`'s `collectDefaultMetrics`.
