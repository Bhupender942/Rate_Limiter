local t        = redis.call('TIME')
local nowSec   = tonumber(t[1])
local nowMicro = tonumber(t[2])

local windowSec = tonumber(ARGV[1])
local limit     = tonumber(ARGV[2])
local burstCap  = tonumber(ARGV[3])
local dryRun    = ARGV[4] == '1'

local refillRate = burstCap / windowSec

local data      = redis.call('HMGET', KEYS[1], 'tokens', 'lastSec', 'lastMicro')
local stored    = tonumber(data[1])
local lastSec   = tonumber(data[2])
local lastMicro = tonumber(data[3])

local tokens

if stored == nil then
  tokens    = burstCap
  lastSec   = nowSec
  lastMicro = nowMicro
else
  local elapsedMicro = (nowSec - lastSec) * 1000000 + (nowMicro - lastMicro)
  local tokensToAdd  = (elapsedMicro / 1000000) * refillRate
  tokens = math.min(burstCap, stored + tokensToAdd)
end

if tokens < 1.0 then
  local waitSec = (1.0 - tokens) / refillRate
  return {0, 0, math.ceil(waitSec * 1000)}
end

local remaining = math.floor(tokens) - 1

if dryRun then
  return {1, math.max(0, remaining), 0}
end

redis.call('HSET', KEYS[1],
  'tokens',    tokens - 1,
  'lastSec',   nowSec,
  'lastMicro', nowMicro
)

local ttlSec = math.ceil(burstCap / refillRate) + 60
redis.call('EXPIRE', KEYS[1], ttlSec)

return {1, math.max(0, remaining), 0}
