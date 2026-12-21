import { createHmac, timingSafeEqual } from 'node:crypto';
import type { TokenClaims } from '@d6/protocol';

/**
 * HMAC-SHA256 signed, base64url encoded tokens.
 *
 * The relay is stateless: a token is valid because it is signed and unexpired,
 * not because the relay remembers issuing it. That lets the relay restart
 * without a database while devices and browsers reconnect automatically.
 */
export class TokenService {
  private readonly secret: Buffer;

  constructor(secret: Buffer) {
    if (secret.length < 32) {
      throw new Error('RELAY_SECRET must be at least 32 bytes');
    }
    this.secret = secret;
  }

  sign(claims: TokenClaims): string {
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const signature = createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  verify(token: string, kind: 'device' | 'client', nowMs = Date.now()): TokenClaims | null {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const separator = token.lastIndexOf('.');
    if (separator <= 0 || separator === token.length - 1) return null;

    const payload = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    const expected = createHmac('sha256', this.secret).update(payload).digest();
    let actual: Buffer;
    try {
      actual = Buffer.from(signature, 'base64url');
    } catch {
      return null;
    }
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }

    let claims: TokenClaims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims;
    } catch {
      return null;
    }
    if (
      typeof claims !== 'object' ||
      claims === null ||
      claims.kind !== kind ||
      typeof claims.sub !== 'string' ||
      typeof claims.epoch !== 'string' ||
      typeof claims.exp !== 'number' ||
      typeof claims.iat !== 'number'
    ) {
      return null;
    }
    if (claims.exp * 1000 <= nowMs) return null;
    if (claims.iat * 1000 > nowMs + 60_000) return null;
    return claims;
  }
}
