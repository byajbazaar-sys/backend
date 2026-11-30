/** A connected app as the person sees it in "ChatGPT & connected apps". */
export interface OAuthConnection {
  id: string;
  clientName: string | null;
  clientHost: string | null;
  shopId: string;
  shopName: string | null;
  scopes: string[];
  createdAt: Date;
  lastUsedAt: Date | null;
}
