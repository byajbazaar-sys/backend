import { ExecutionContext, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { EUserType, ISubscriptionAccessChecker, SUBSCRIPTION_ACCESS_CHECKER } from '@shared-libs';
import type { Request } from 'express';

import {
  IOAuthService,
  IUsersRepository,
  OAUTH_SERVICE,
  OAuthServerOptions,
  oauthScopeIds,
  scopedPermissions,
  scopeFor,
  ShopAccessService,
  USERS_REPOSITORY,
  WebAppOptions,
} from '../../../application';
import { AiMcpEndpoints, AiMcpPrincipal, IAiMcpAccess } from '../../mcp/ports/mcp.ports';

/**
 * The MCP channel's view of ByajBazaar: OAuth access tokens (oauth feature), the person's current role in the shop
 * (shop access rules — a removed member loses MCP access at once), the shop's plan (paywall) and web app links.
 */
@Injectable()
export class ByajBazaarMcpAccessAdapter implements IAiMcpAccess {
  constructor(
    private readonly options: OAuthServerOptions,
    @Inject(OAUTH_SERVICE) private readonly oauth: IOAuthService,
    private readonly shops: ShopAccessService,
    @Inject(SUBSCRIPTION_ACCESS_CHECKER) private readonly plans: ISubscriptionAccessChecker,
    @Inject(USERS_REPOSITORY) private readonly users: IUsersRepository,
    private readonly webApp: WebAppOptions,
  ) {}

  get enabled(): boolean {
    return this.options.enabled;
  }

  endpoints(request: Request): AiMcpEndpoints {
    const base = this.options.baseUrl(request);
    return { resource: this.options.resourceUrl(base), resourceMetadata: this.options.resourceMetadataUrl(base) };
  }

  async authenticate(token: string, request: Request): Promise<AiMcpPrincipal | null> {
    const access = await this.oauth.verifyAccessToken(token, this.endpoints(request).resource);
    if (!access) return null;
    const shop = await this.shops.accessFor(access.actorUserId, access.shopId);
    if (!shop) return null;

    // The connection can do what its scopes allow AND the person's role allows — never more than the role.
    const role: Record<string, string> = { ...shop.permissions };
    return {
      grantId: access.grantId,
      clientName: access.clientName,
      actor: {
        shopId: access.shopId,
        actorUserId: access.actorUserId,
        shopRole: shop.role,
        permissions: scopedPermissions(role, access.scopes),
        channel: 'mcp',
      },
      rolePermissions: role,
      scopes: access.scopes,
    };
  }

  /** The same paywall as every API call (the plan belongs to the shop's owner). */
  async planProblem(principal: AiMcpPrincipal, request: Request): Promise<string | null> {
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    try {
      await this.plans.assertAccess(
        { userId: principal.actor.shopId, actorUserId: principal.actor.actorUserId, userType: EUserType.User },
        context,
      );
      return null;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === (HttpStatus.PAYMENT_REQUIRED as number)) {
        const body = err.getResponse() as { message?: unknown };
        return typeof body?.message === 'string' ? body.message : 'This shop’s ByajBazaar plan has ended.';
      }
      throw err;
    }
  }

  scopeFor(module: string, level: 'view' | 'edit'): string | null {
    return scopeFor(module, level);
  }

  scopes(): string[] {
    return oauthScopeIds();
  }

  async profile(principal: AiMcpPrincipal) {
    const { shopId, actorUserId } = principal.actor;
    const [shop, person] = await Promise.all([
      this.users.findById(shopId),
      actorUserId === shopId ? Promise.resolve(null) : this.users.findById(actorUserId),
    ]);
    const who = person ?? shop;
    return {
      shopName: shop?.businessName?.trim() || null,
      personName: [who?.firstName, who?.lastName].filter(Boolean).join(' ').trim() || null,
      email: who?.email ?? null,
    };
  }

  webUrl(path: string): string {
    return `${this.webApp.getBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  }
}
