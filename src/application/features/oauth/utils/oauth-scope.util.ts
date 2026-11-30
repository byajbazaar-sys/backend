import { allows, ShopPermissions } from '../../shops/domain/shop-permissions';
import { OAUTH_SCOPES, OAuthScope } from '../domain';

/** Every scope id, in catalog order. */
export const oauthScopeIds = (): string[] => OAUTH_SCOPES.map((s) => s.id);

/** A space-separated `scope` parameter as a list (duplicates and unknown values dropped, catalog order). */
export function parseScopes(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  const wanted = new Set(raw.split(/\s+/).filter(Boolean).slice(0, 50));
  return OAUTH_SCOPES.filter((s) => wanted.has(s.id)).map((s) => s.id);
}

/** Only known scope ids, in catalog order. */
export function knownScopes(ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  return OAUTH_SCOPES.filter((s) => wanted.has(s.id)).map((s) => s.id);
}

export const scopesById = (ids: readonly string[]): OAuthScope[] => {
  const wanted = new Set(ids);
  return OAUTH_SCOPES.filter((s) => wanted.has(s.id));
};

/** The person's role in the shop allows this scope (a scope can only narrow the role, never widen it). */
export function scopeAllowedBy(permissions: ShopPermissions, scopeId: string): boolean {
  const scope = OAUTH_SCOPES.find((s) => s.id === scopeId);
  return !!scope && allows(permissions, scope.module, scope.level);
}

/** The scope that grants `level` on `module`, if any. */
export function scopeFor(module: string, level: 'view' | 'edit'): string | null {
  return OAUTH_SCOPES.find((s) => s.module === module && s.level === level)?.id ?? null;
}

const LEVEL_RANK: Record<string, number> = { none: 0, view: 1, edit: 2 };
const LEVEL_BY_RANK = ['none', 'view', 'edit'] as const;

/**
 * What a connection may do per module: the level its scopes grant, capped by the person's role in the shop. A write
 * scope includes reading; a module without a scope (billing, team …) is `none`.
 */
export function scopedPermissions(role: Record<string, string>, scopeIds: readonly string[]): Record<string, string> {
  const result: Record<string, string> = Object.fromEntries(Object.keys(role).map((m) => [m, 'none']));
  for (const id of scopeIds) {
    const scope = OAUTH_SCOPES.find((s) => s.id === id);
    if (!scope) continue;
    const allowed = Math.min(LEVEL_RANK[role[scope.module]] ?? 0, LEVEL_RANK[scope.level]);
    if (allowed > (LEVEL_RANK[result[scope.module]] ?? 0)) result[scope.module] = LEVEL_BY_RANK[allowed];
  }
  return result;
}
