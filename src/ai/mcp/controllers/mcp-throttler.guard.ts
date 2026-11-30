import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash } from 'crypto';

/**
 * Rate limit per connection, not per IP: every ChatGPT user's calls come from OpenAI's few addresses, so an IP limit
 * would throttle all of them together. Requests without a token fall back to the IP.
 */
@Injectable()
export class AiMcpThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, any>): Promise<string> {
    const auth: unknown = req.headers?.authorization;
    if (typeof auth === 'string' && auth.startsWith('Bearer ') && auth.length > 7) {
      return Promise.resolve(`mcp:${createHash('sha256').update(auth.slice(7)).digest('hex').slice(0, 32)}`);
    }
    return Promise.resolve(String(req.ip ?? 'unknown'));
  }
}
