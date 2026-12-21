export class RuleResolver {
  constructor(rules) {
    this.rules = rules;
  }

  resolve(ctx) {
    return this.rules.filter(rule => this._matches(rule, ctx));
  }

  _matches(rule, ctx) {
    switch (rule.scope) {
      case 'global':
        return true;
      case 'user':
        return Boolean(ctx.userId);
      case 'api_key':
        return Boolean(ctx.apiKey);
      case 'endpoint':
        if (rule.endpoint) {
          return ctx.endpoint === rule.endpoint;
        }
        return true;
      default:
        return false;
    }
  }
}
