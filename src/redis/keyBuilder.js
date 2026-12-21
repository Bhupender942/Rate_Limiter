export function buildKey(rule, ctx) {
  const identityMap = {
    global:   'global',
    user:     ctx.userId   ?? 'anonymous',
    api_key:  ctx.apiKey   ?? 'unknown',
    endpoint: ctx.endpoint ?? '/',
  };

  const identity     = identityMap[rule.scope];
  const safeIdentity = String(identity).replace(/:/g, '_');

  return `rl:${rule.scope}:${rule.id}:${safeIdentity}`;
}
