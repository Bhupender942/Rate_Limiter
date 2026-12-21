local t     = redis.call('TIME')
local nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local key      = KEYS[1]
local windowMs = tonumber(ARGV[1]) * 1000
local limit    = tonumber(ARGV[2])
local token    = ARGV[3]
local dryRun   = ARGV[4] == '1'

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs - windowMs)

local count = tonumber(redis.call('ZCARD', key))

if count < limit then
  if not dryRun then
    redis.call('ZADD', key, nowMs, token)
    redis.call('PEXPIRE', key, windowMs)
  end
  return {1, limit - count - 1, 0}
else
  local range = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if #range >= 2 then
    local oldestScore = tonumber(range[2])
    retryAfterMs = (oldestScore + windowMs) - nowMs
  end
  return {0, 0, math.max(0, retryAfterMs)}
end
