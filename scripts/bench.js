#!/usr/bin/env node

/**
 * bench.js — load test for the distributed rate limiter
 *
 * Runs two phases:
 *   1. Correctness check: fires CONCURRENCY requests simultaneously and asserts
 *      that allowed ≤ configured limit (proves Lua atomicity under async load).
 *   2. Throughput benchmark: uses autocannon to measure raw req/s and p50/p99
 *      latency against the /check-limit endpoint.
 *
 * Usage:
 *   npm run bench                        # default: localhost:3000
 *   BASE_URL=http://localhost:3001 npm run bench   # second instance
 *
 * Prerequisites:
 *   docker compose up   (or: redis-server + npm start in two terminals)
 */

import autocannon from 'autocannon';

const BASE_URL     = process.env.BASE_URL   || 'http://localhost:3000';
const BENCH_LIMIT  = parseInt(process.env.BENCH_LIMIT  || '100', 10);
const CONCURRENCY  = parseInt(process.env.CONCURRENCY  || '200', 10);
const DURATION_SEC = parseInt(process.env.DURATION_SEC || '10',  10);

const CHECK_LIMIT_BODY = JSON.stringify({
  userId:   'bench-user',
  endpoint: '/api/ping',
});

// ── Phase 1: Correctness check ────────────────────────────────────────────────

async function runCorrectnessCheck() {
  console.log(`\n[correctness] firing ${CONCURRENCY} concurrent requests, limit = ${BENCH_LIMIT}`);
  console.log(`[correctness] target: ${BASE_URL}/check-limit\n`);

  const requests = Array.from({ length: CONCURRENCY }, () =>
    fetch(`${BASE_URL}/check-limit`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    CHECK_LIMIT_BODY,
    }).then(r => r.json())
  );

  const results = await Promise.all(requests);

  const allowed  = results.filter(r => r.allowed).length;
  const rejected = results.filter(r => !r.allowed).length;

  console.log(`  total requests : ${CONCURRENCY}`);
  console.log(`  allowed        : ${allowed}`);
  console.log(`  rejected       : ${rejected}`);
  console.log(`  over-allowed   : ${Math.max(0, allowed - BENCH_LIMIT)}`);
  console.log(`  status         : ${allowed <= BENCH_LIMIT ? '✓ PASS' : '✗ FAIL — over-allowed!'}\n`);

  return { allowed, rejected, pass: allowed <= BENCH_LIMIT };
}

// ── Phase 2: Throughput benchmark ─────────────────────────────────────────────

async function runThroughputBenchmark() {
  console.log(`[throughput] autocannon for ${DURATION_SEC}s, connections = ${CONCURRENCY}`);
  console.log(`[throughput] target: ${BASE_URL}/check-limit\n`);

  return new Promise((resolve, reject) => {
    const instance = autocannon({
      url:         `${BASE_URL}/check-limit`,
      method:      'POST',
      headers:     { 'content-type': 'application/json' },
      body:        CHECK_LIMIT_BODY,
      connections: CONCURRENCY,
      duration:    DURATION_SEC,
    }, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });

    autocannon.track(instance, { renderProgressBar: true });
  });
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('='.repeat(60));
  console.log('  Rate Limiter Benchmark');
  console.log(`  target   : ${BASE_URL}`);
  console.log(`  limit    : ${BENCH_LIMIT} req per window`);
  console.log('='.repeat(60));

  const correctness = await runCorrectnessCheck();

  const result = await runThroughputBenchmark();

  console.log('\n[throughput results]');
  console.log(`  requests/sec (avg) : ${result.requests.average.toFixed(1)}`);
  console.log(`  requests/sec (max) : ${result.requests.max}`);
  console.log(`  latency p50        : ${result.latency.p50} ms`);
  console.log(`  latency p99        : ${result.latency.p99} ms`);
  console.log(`  total requests     : ${result.requests.total}`);
  console.log(`  2xx responses      : ${result['2xx']}`);
  console.log(`  non-2xx responses  : ${result.non2xx}`);
  console.log(`  errors             : ${result.errors}`);

  console.log('\n' + '='.repeat(60));
  console.log(`  correctness  : ${correctness.pass ? '✓ PASS' : '✗ FAIL'}`);
  console.log('='.repeat(60) + '\n');
}

main().catch(err => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});
