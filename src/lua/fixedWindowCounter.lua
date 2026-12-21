local t      = redis.call('TIME')
local nowSec = tonumber(t[1])

local windowSec    = tonumber(ARGV[1])
local limit        = tonumber(ARGV[2])
local dryRun       = ARGV[3] == '1'

local windowEnd    = (math.floor(nowSec / windowSec) + 1) * windowSec
local ttlSec       = windowEnd - nowSec
local retryAfterMs = ttlSec * 1000

local current = tonumber(redis.call('GET', KEYS[1])) or 0

if current >= limit then
  return {0, 0, retryAfterMs}
end

if dryRun then
  return {1, limit - current - 1, 0}
end

local newCount = tonumber(redis.call('INCR', KEYS[1]))

if newCount == 1 then
  redis.call('EXPIRE', KEYS[1], ttlSec)
end

return {1, math.max(0, limit - newCount), 0}
