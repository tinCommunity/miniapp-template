// The adapter against the real tin.js (test/fixtures/tin-v1.js — a copy of https://tin.bar/tin/v1.js)
// and a fake tin.bar host that speaks the bridge protocol v1 (hello → init + MessageChannel → calls).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TinApi, TinContext } from '../src/tin/tin';
import { checkTx, startSession, WalletError } from '../src/tin/session';

const TIN_JS = readFileSync(new URL('./fixtures/tin-v1.js', import.meta.url), 'utf8');
const HOST = 'https://tin.bar';
const USER = 'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG';

type Call = { method: string; params: unknown };
type Handler = (params: unknown) => { result: unknown } | { error: { code: string; message: string } };

const context = (over: Partial<TinContext> = {}): TinContext => ({
    v: 1,
    app: { slug: 'demo', name: 'Demo' },
    user: { wallet: USER },
    lang: 'ru',
    theme: { scheme: 'dark' },
    from: null,
    platform: 'mobile',
    ...over,
});

const opened: MessagePort[] = [];
afterEach(() => {
    opened.splice(0).forEach((p) => p.close());
    vi.unstubAllGlobals();
});

/** Runs tin.js in a fake framed window whose parent is a fake tin.bar. */
function fakeTinbar(ctx: TinContext, handlers: Record<string, Handler> = {}) {
    const calls: Call[] = [];
    const appListeners: Array<(e: unknown) => void> = [];
    let hostPort: MessagePort | null = null;
    const parent = {
        postMessage(msg: { tinbar?: string }, targetOrigin: string) {
            if (targetOrigin !== HOST || msg?.tinbar !== 'hello' || hostPort) return;
            const ch = new MessageChannel();
            hostPort = ch.port1;
            opened.push(ch.port1, ch.port2);
            ch.port1.onmessage = (e: MessageEvent) => {
                const { id, method, params } = e.data as { id: number; method: string; params: unknown };
                calls.push({ method, params });
                const h = handlers[method];
                ch.port1.postMessage({ id, ...(h ? h(params) : { result: method === 'getContext' ? ctx : true }) });
            };
            const init = { source: parent, origin: HOST, data: { tinbar: 'init', v: 1, context: ctx }, ports: [ch.port2] };
            setTimeout(() => appListeners.forEach((fn) => fn(init)));
        },
    };
    const win: Record<string, unknown> = {
        parent,
        addEventListener: (type: string, fn: (e: unknown) => void) => type === 'message' && appListeners.push(fn),
    };
    vm.runInNewContext(TIN_JS, {
        window: win,
        document: { currentScript: { src: `${HOST}/tin/v1.js` } },
        URL,
        setTimeout,
        clearTimeout,
        Promise,
        Error,
    });
    return {
        tin: win.Tin as TinApi,
        calls,
        emit: (event: string, data: unknown) => hostPort!.postMessage({ event, data }),
    };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe('inside tin.bar (real tin.js)', () => {
    it('takes wallet, language and theme from tin.bar', async () => {
        const { tin, calls } = fakeTinbar(context({ initData: 'jwt-1' }));
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        expect(s.mode).toBe('tinbar');
        expect(s.wallet).toBe(USER);
        expect(s.lang).toBe('ru');
        expect(s.scheme).toBe('dark');
        expect(s.canDisconnect).toBe(false);
        expect(s.initData).toBe('jwt-1');
        expect(calls.map((c) => c.method)).toEqual(['ready', 'getContext']);
    });

    it('sends a transfer through the bridge with tin.bar limits applied', async () => {
        const { tin, calls } = fakeTinbar(context(), { 'wallet.sendTransaction': () => ({ result: { boc: 'te6c' } }) });
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        const now = Math.floor(Date.now() / 1000);
        const res = await s.sendTransaction({ validUntil: now + 3600, messages: [{ address: USER, amount: '10000000' }] });
        expect(res).toEqual({ boc: 'te6c' });
        const p = calls.at(-1)!.params as { validUntil: number; messages: unknown[] };
        expect(calls.at(-1)!.method).toBe('wallet.sendTransaction');
        expect(p.validUntil).toBeLessThanOrEqual(now + 301);
        expect(p.messages).toEqual([{ address: USER, amount: '10000000' }]);
    });

    it('turns tin.bar errors into WalletError codes', async () => {
        const { tin } = fakeTinbar(context(), {
            'wallet.sendTransaction': () => ({ error: { code: 'user_rejected', message: 'no' } }),
        });
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        const err = await s.sendTransaction({ messages: [{ address: USER, amount: '1' }] }).catch((e) => e);
        expect(err).toBeInstanceOf(WalletError);
        expect(err.code).toBe('user_rejected');
    });

    it('a guest signs in through tin.bar; wallet and theme events update the session', async () => {
        const { tin, emit } = fakeTinbar(context({ user: null, theme: { scheme: 'light' } }), {
            'wallet.connect': () => ({ result: { wallet: USER } }),
        });
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        const changes = vi.fn();
        s.onChange(changes);
        expect(s.wallet).toBeNull();
        expect(await s.connect()).toBe(USER);
        expect(s.wallet).toBe(USER);
        emit('walletChanged', { wallet: USER, initData: 'jwt-2' });
        await tick();
        expect(s.initData).toBe('jwt-2');
        emit('walletChanged', { wallet: null, initData: null });
        emit('themeChanged', { scheme: 'dark' });
        await tick();
        expect(s.wallet).toBeNull();
        expect(s.initData).toBeNull();
        expect(s.scheme).toBe('dark');
        expect(changes).toHaveBeenCalledTimes(3);
    });

    it('a testnet build refuses transfers inside tin.bar (tin.bar is mainnet)', async () => {
        const { tin, calls } = fakeTinbar(context());
        const s = await startSession({ network: 'testnet', manifestUrl: 'x', tin });
        expect(s.wrongNetwork).toBe(true);
        const err = await s.sendTransaction({ messages: [{ address: USER, amount: '1' }] }).catch((e) => e);
        expect(err.code).toBe('wrong_network');
        expect(calls.some((c) => c.method === 'wallet.sendTransaction')).toBe(false);
    });

    it('getInitData asks tin.bar for a fresh string', async () => {
        let n = 0;
        const { tin } = fakeTinbar(context(), {
            getContext: () => ({ result: context({ initData: `jwt-${++n}` }) }),
        });
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        expect(s.initData).toBe('jwt-1');
        expect(await s.getInitData()).toBe('jwt-2');
        expect(s.initData).toBe('jwt-2');
    });

    it('s.nft.mine — NFT of the signed-in wallet; a guest gets not_signed_in', async () => {
        const urls: string[] = [];
        const fetch = (async (url: string) => {
            urls.push(url);
            return new Response(JSON.stringify({ items: [], cursor: null }), { status: 200 });
        }) as unknown as typeof globalThis.fetch;
        const signed = await startSession({ network: 'mainnet', manifestUrl: 'x', tin: fakeTinbar(context()).tin, fetch });
        expect(await signed.nft.mine({ limit: 3 })).toEqual({ items: [], cursor: null });
        expect(urls).toEqual([`https://tin.bar/api/v1/wallets/${USER}/nfts?limit=3`]);
        const guest = await startSession({ network: 'mainnet', manifestUrl: 'x', tin: fakeTinbar(context({ user: null })).tin, fetch });
        await expect(guest.nft.mine()).rejects.toMatchObject({ code: 'not_signed_in' });
    });

    it('openLink and close go to tin.bar', async () => {
        const { tin, calls } = fakeTinbar(context());
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin });
        await s.openLink('https://ton.org');
        await s.close();
        expect(calls.slice(-2)).toEqual([
            { method: 'openLink', params: { url: 'https://ton.org' } },
            { method: 'close', params: undefined },
        ]);
    });
});

describe('checkTx (same limits as tin.bar)', () => {
    const m = { address: USER, amount: '1' };
    it('1 to 4 messages, nanotons as integer strings, validUntil within 5 minutes', () => {
        expect(() => checkTx({ messages: [] })).toThrow(WalletError);
        expect(() => checkTx({ messages: [m, m, m, m, m] })).toThrow(/messages/);
        expect(() => checkTx({ messages: [{ ...m, amount: '0.01' }] })).toThrow(/amount/);
        expect(() => checkTx({ messages: [{ ...m, amount: '01' }] })).toThrow(/amount/);
        expect(() => checkTx({ validUntil: 100, messages: [m] }, 200)).toThrow(/validUntil/);
        expect(checkTx({ messages: [m] }, 1000).validUntil).toBe(1300);
        expect(checkTx({ validUntil: 1100, messages: [m] }, 1000).validUntil).toBe(1100);
    });
});

describe('opened on its own (TON Connect)', () => {
    it('falls back to TON Connect when tin.bar does not answer', async () => {
        const ui = await mockTonConnect();
        const tin = { ready: async () => false } as unknown as TinApi;
        const s = await startSession({ network: 'mainnet', manifestUrl: 'https://app.example/m.json', tin });
        expect(s.mode).toBe('standalone');
        expect(s.context).toBeNull();
        expect(s.wallet).toBeNull();
        expect(s.initData).toBeNull();
        expect(await s.getInitData()).toBeNull();

        const addr = await s.connect();
        expect(addr).toMatch(/^UQ/);
        expect(s.wallet).toBe(addr);
        expect(s.canDisconnect).toBe(true);

        const res = await s.sendTransaction({ messages: [{ address: addr, amount: '5' }] });
        expect(res).toEqual({ boc: 'boc' });
        expect(ui.sent[0]).toMatchObject({ network: '-239', messages: [{ address: addr, amount: '5' }] });

        ui.reject = true;
        const err = await s.sendTransaction({ messages: [{ address: addr, amount: '5' }] }).catch((e) => e);
        expect(err.code).toBe('user_rejected');
    });

    it('works without tin.js at all (script failed to load)', async () => {
        await mockTonConnect();
        const s = await startSession({ network: 'mainnet', manifestUrl: 'x', tin: undefined });
        expect(s.mode).toBe('standalone');
    });
});

async function mockTonConnect() {
    vi.stubGlobal('window', {
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        open: vi.fn(),
    });
    const state = { sent: [] as unknown[], reject: false };
    // @tonconnect/ui re-exports these from @tonconnect/sdk (the UI part needs a real browser)
    const { CHAIN, UserRejectsError, toUserFriendlyAddress } = await import('@tonconnect/sdk');
    class FakeUI {
        wallet: unknown = null;
        connected = false;
        connectionRestored = Promise.resolve(false);
        uiOptions = {};
        private status: Array<(w: unknown) => void> = [];
        onStatusChange(fn: (w: unknown) => void) {
            this.status.push(fn);
            return () => (this.status = this.status.filter((f) => f !== fn));
        }
        onModalStateChange() {
            return () => {};
        }
        async openModal() {
            this.wallet = { account: { address: '0:' + 'ab'.repeat(32), chain: CHAIN.MAINNET } };
            this.connected = true;
            this.status.slice().forEach((f) => f(this.wallet));
        }
        async disconnect() {}
        async sendTransaction(tx: unknown) {
            if (state.reject) throw new UserRejectsError();
            state.sent.push(tx);
            return { boc: 'boc' };
        }
    }
    vi.doMock('@tonconnect/ui', () => ({ TonConnectUI: FakeUI, THEME: { LIGHT: 'LIGHT', DARK: 'DARK' }, CHAIN, UserRejectsError, toUserFriendlyAddress }));
    return state;
}
