import type { ShopModule } from '../../shops/domain/shop-permissions';

/**
 * A permission an MCP client (ChatGPT) can ask for: read or write access to one shop module. A connection never gets
 * more than the person's own role allows in that shop — the scope only narrows it.
 */
export interface OAuthScope {
  /** Sent on the wire, e.g. `inventory:read`. */
  id: string;
  module: ShopModule;
  /** The shop access level this scope stands for (read = view, write = edit). */
  level: 'view' | 'edit';
  /** Shown on the consent screen. */
  title: string;
  description: string;
}
