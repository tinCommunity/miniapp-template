// Checks tin.bar initData on the server of a mini app, like Telegram initData.
// No dependencies: Node 18+ (node:crypto, fetch). Copy this file into your server.
//
// tin.bar gives the app `initData` (inside tin.bar, signed-in user): a JWT signed by tin.bar with
// Ed25519 (`alg: EdDSA`). Your page sends it to your server once (e.g. on login); the server
// checks it here and then uses its own session. Any JWT library with EdDSA works too
// (`jose`: createRemoteJWKSet + jwtVerify with audience `tinbar:app:<id>`).
import { createPublicKey, verify } from 'node:crypto';

export interface InitDataUser {
    /** Wallet, user-friendly (`UQ…`). */
    wallet: string;
    /** Same wallet, raw (`0:…`, lowercase): use it as the user id. */
    raw: string;
    appId: number;
    /** Domain of the app when the string was issued. */
    origin: string;
    /** TON network of tin.bar: `-239` mainnet, `-3` testnet. */
    network: string;
    issuedAt: Date;
    expiresAt: Date;
    /** Unique id of this string (store it if you want to accept each string once). */
    id: string;
}

export type InitDataErrorCode =
    | 'malformed'
    | 'unsupported_alg'
    | 'unknown_key'
    | 'bad_signature'
    | 'wrong_issuer'
    | 'wrong_audience'
    | 'expired'
    | 'not_yet_valid'
    | 'jwks_unavailable';

export class InitDataError extends Error {
    readonly code: InitDataErrorCode;
    constructor(code: InitDataErrorCode, message?: string) {
        super(message || code);
        this.name = 'InitDataError';
        this.code = code;
    }
}

export interface VerifyOptions {
    /** Your app id (tin.bar → My apps → API keys). The string must be issued for this app. */
    appId: number;
    /** Who signs: `https://tin.bar` (default). */
    issuer?: string;
    /** Public keys; default `<issuer>/api/miniapps/jwks`. */
    jwksUrl?: string;
    /** Allowed clock difference, seconds (default 60). */
    clockSkewSec?: number;
    /** For tests. */
    now?: () => number;
    fetch?: typeof fetch;
}

interface Jwk {
    kty: string;
    crv: string;
    x: string;
    kid: string;
    alg?: string;
}

/** Keys are cached for an hour; an unknown `kid` re-reads them, at most once a minute. */
const JWKS_TTL_MS = 3_600_000;
const JWKS_RETRY_MS = 60_000;
const jwksCache = new Map<string, { keys: Jwk[]; at: number }>();

async function loadKeys(url: string, now: number, doFetch: typeof fetch, force: boolean): Promise<Jwk[]> {
    const cached = jwksCache.get(url);
    if (cached && now - cached.at < (force ? JWKS_RETRY_MS : JWKS_TTL_MS)) return cached.keys;
    try {
        const res = await doFetch(url, { headers: { accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { keys?: Jwk[] };
        const keys = (body.keys ?? []).filter((k) => k.kty === 'OKP' && k.crv === 'Ed25519');
        jwksCache.set(url, { keys, at: now });
        return keys;
    } catch (e) {
        if (cached) return cached.keys; // tin.bar is down: keep the keys we have
        throw new InitDataError('jwks_unavailable', `Cannot load ${url}: ${(e as Error).message}`);
    }
}

function part<T>(s: string | undefined): T {
    if (!s) throw new InitDataError('malformed');
    try {
        return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as T;
    } catch {
        throw new InitDataError('malformed');
    }
}

/** Checks the signature and the fields. Returns the user or throws `InitDataError`. */
export async function verifyInitData(initData: string, opts: VerifyOptions): Promise<InitDataUser> {
    const issuer = (opts.issuer ?? 'https://tin.bar').replace(/\/$/, '');
    const jwksUrl = opts.jwksUrl ?? `${issuer}/api/miniapps/jwks`;
    const now = opts.now?.() ?? Date.now();
    const skew = opts.clockSkewSec ?? 60;
    const doFetch = opts.fetch ?? fetch;

    if (typeof initData !== 'string' || initData.length > 4096) throw new InitDataError('malformed');
    const [h, p, s, extra] = initData.split('.');
    if (!h || !p || !s || extra !== undefined) throw new InitDataError('malformed');
    const header = part<{ alg?: string; kid?: string }>(h);
    if (header.alg !== 'EdDSA') throw new InitDataError('unsupported_alg');

    let keys = await loadKeys(jwksUrl, now, doFetch, false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
        keys = await loadKeys(jwksUrl, now, doFetch, true); // the key was rotated
        jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) throw new InitDataError('unknown_key');
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, format: 'jwk' });
    if (!verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) {
        throw new InitDataError('bad_signature');
    }

    const c = part<{
        iss?: string;
        aud?: string;
        sub?: string;
        wallet?: string;
        app?: { id?: number };
        origin?: string;
        net?: string;
        iat?: number;
        exp?: number;
        jti?: string;
    }>(p);
    if (c.iss !== issuer) throw new InitDataError('wrong_issuer');
    if (c.aud !== `tinbar:app:${opts.appId}`) throw new InitDataError('wrong_audience');
    const sec = Math.floor(now / 1000);
    if (typeof c.exp !== 'number' || c.exp + skew <= sec) throw new InitDataError('expired');
    if (typeof c.iat !== 'number' || c.iat - skew > sec) throw new InitDataError('not_yet_valid');
    if (!c.sub || !c.wallet) throw new InitDataError('malformed');
    return {
        wallet: c.wallet,
        raw: c.sub,
        appId: opts.appId,
        origin: c.origin ?? '',
        network: c.net ?? '-239',
        issuedAt: new Date(c.iat * 1000),
        expiresAt: new Date(c.exp * 1000),
        id: c.jti ?? '',
    };
}
