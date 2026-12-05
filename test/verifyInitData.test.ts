// verifyInitData against strings signed the same way tin.bar signs them (JWT, EdDSA, Ed25519).
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { verifyInitData } from '../server/verifyInitData';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

function keyPair() {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const x = publicKey.export({ format: 'jwk' }).x!;
    const kid = createHash('sha256').update(x).digest('base64url').slice(0, 16);
    return { privateKey, jwk: { kty: 'OKP', crv: 'Ed25519', x, kid, use: 'sig', alg: 'EdDSA' } };
}

function issue(key: KeyObject, kid: string, over: Record<string, unknown> = {}, alg = 'EdDSA') {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg, typ: 'JWT', kid });
    const body = b64({
        iss: 'https://tin.bar',
        aud: 'tinbar:app:17',
        sub: `0:${'ab'.repeat(32)}`,
        wallet: 'UQ-wallet',
        app: { id: 17, slug: 'gum' },
        origin: 'https://app.example.org',
        net: '-239',
        iat: now,
        exp: now + 3600,
        jti: 'nonce-1',
        ...over,
    });
    return `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}

let n = 0;
/** Each test — its own JWKS address (the keys cache is per address). */
function jwksServer(keys: unknown[]) {
    const url = `https://tin.test/${++n}/jwks`;
    const fetch = vi.fn(async () => new Response(JSON.stringify({ keys }), { status: 200 }));
    return { url, fetch, opts: { appId: 17, jwksUrl: url, fetch: fetch as unknown as typeof globalThis.fetch } };
}

describe('verifyInitData', () => {
    it('a string from tin.bar: the user', async () => {
        const k = keyPair();
        const { opts } = jwksServer([k.jwk]);
        const user = await verifyInitData(issue(k.privateKey, k.jwk.kid), opts);
        expect(user).toMatchObject({
            wallet: 'UQ-wallet',
            raw: `0:${'ab'.repeat(32)}`,
            appId: 17,
            origin: 'https://app.example.org',
            network: '-239',
            id: 'nonce-1',
        });
    });

    it('forged, another app, expired, from the future, alg none — rejected', async () => {
        const k = keyPair();
        const { opts } = jwksServer([k.jwk]);
        const good = issue(k.privateKey, k.jwk.kid);
        const [h, , s] = good.split('.');
        const forged = `${h}.${b64({ aud: 'tinbar:app:17', sub: '0:evil' })}.${s}`;
        const now = Math.floor(Date.now() / 1000);
        const cases: [string, string][] = [
            [forged, 'bad_signature'],
            [issue(k.privateKey, k.jwk.kid, { aud: 'tinbar:app:18' }), 'wrong_audience'],
            [issue(k.privateKey, k.jwk.kid, { iss: 'https://evil.example' }), 'wrong_issuer'],
            [issue(k.privateKey, k.jwk.kid, { iat: now - 7200, exp: now - 3600 }), 'expired'],
            [issue(k.privateKey, k.jwk.kid, { iat: now + 600 }), 'not_yet_valid'],
            [issue(k.privateKey, k.jwk.kid, {}, 'none'), 'unsupported_alg'],
            ['not.a.jwt.at-all', 'malformed'],
        ];
        for (const [token, code] of cases) {
            await expect(verifyInitData(token, opts)).rejects.toMatchObject({ name: 'InitDataError', code });
        }
    });

    it('another signer (unknown kid) — rejected; keys are re-read once, not on every request', async () => {
        const ours = keyPair();
        const theirs = keyPair();
        const { opts, fetch } = jwksServer([ours.jwk]);
        await verifyInitData(issue(ours.privateKey, ours.jwk.kid), opts);
        await verifyInitData(issue(ours.privateKey, ours.jwk.kid), opts);
        expect(fetch).toHaveBeenCalledTimes(1);
        await expect(verifyInitData(issue(theirs.privateKey, theirs.jwk.kid), opts)).rejects.toMatchObject({
            code: 'unknown_key',
        });
        // a key with our kid but another key pair still fails on the signature
        await expect(verifyInitData(issue(theirs.privateKey, ours.jwk.kid), opts)).rejects.toMatchObject({
            code: 'bad_signature',
        });
    });

    it('tin.bar changed its key: the new kid makes the server re-read the keys', async () => {
        const oldKey = keyPair();
        const newKey = keyPair();
        let published = [oldKey.jwk];
        const url = `https://tin.test/rotate/jwks`;
        const fetch = vi.fn(async () => new Response(JSON.stringify({ keys: published }), { status: 200 }));
        const opts = { appId: 17, jwksUrl: url, fetch: fetch as unknown as typeof globalThis.fetch };
        await verifyInitData(issue(oldKey.privateKey, oldKey.jwk.kid), opts);
        published = [newKey.jwk, oldKey.jwk];
        // within a minute of the last read the keys are not re-read: unknown
        await expect(verifyInitData(issue(newKey.privateKey, newKey.jwk.kid), opts)).rejects.toMatchObject({
            code: 'unknown_key',
        });
        const later = { ...opts, now: () => Date.now() + 61_000 };
        await expect(verifyInitData(issue(newKey.privateKey, newKey.jwk.kid), later)).resolves.toMatchObject({
            appId: 17,
        });
    });
});
