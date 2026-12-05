// One API for the app, two ways to work:
//  - inside tin.bar: through tin.js (the user is already signed in on tin.bar, every transfer is
//    confirmed in the tin.bar window and then in the wallet);
//  - opened on its own: through TON Connect (the page connects the wallet itself).
// The app code calls only `Session` and does not care where it runs.

import { createTinbarApi, type NftPage, type PageOptions, type TinbarApi } from './api';
import type { TinApi, TinContext, TinErrorCode, TinTx } from './tin';

export type Mode = 'tinbar' | 'standalone';
export type Scheme = 'light' | 'dark';
export type Network = 'mainnet' | 'testnet';
export type WalletErrorCode = TinErrorCode | 'wrong_network';

export class WalletError extends Error {
    readonly code: WalletErrorCode;
    constructor(code: WalletErrorCode, message?: string) {
        super(message || code);
        this.name = 'WalletError';
        this.code = code;
    }
}

/** NFT data from the tin.bar open API (read-only); works in both modes. */
export type NftData = TinbarApi['nft'] & {
    /** NFT of the signed-in wallet (not signed in — `not_signed_in`). */
    mine(o?: PageOptions & { collection?: string | string[] }): Promise<NftPage>;
};

export interface Session {
    readonly mode: Mode;
    /** tin.bar context (app, platform, where it was opened from); null outside tin.bar. */
    readonly context: TinContext | null;
    /** UI language: tin.bar's one, or the browser's outside tin.bar. */
    readonly lang: string;
    readonly scheme: Scheme;
    /** User-friendly address (`UQ…`) or null — not signed in. Show it; do not trust it on a server. */
    readonly wallet: string | null;
    /**
     * Inside tin.bar, signed in: a string signed by tin.bar for your server (JWT, 1 hour). Send it to
     * your server and verify it there (`server/verifyInitData.ts`). null outside tin.bar: there the
     * server must check the wallet itself (TON Connect `ton_proof`).
     */
    readonly initData: string | null;
    /** A fresh `initData` (asks tin.bar again; the one in `initData` may be close to expiry). */
    getInitData(): Promise<string | null>;
    /** The wallet is on another network than the app (`VITE_NETWORK`): transfers are refused. */
    readonly wrongNetwork: boolean;
    /** Only outside tin.bar: inside, the user signs out on tin.bar itself. */
    readonly canDisconnect: boolean;
    /** Sign in (tin.bar window or TON Connect modal); resolves with the address. */
    connect(): Promise<string>;
    disconnect(): Promise<void>;
    /** Same format as TON Connect. Resolves with the signed message BOC. */
    sendTransaction(tx: TinTx): Promise<{ boc: string }>;
    /** Inside tin.bar — after the tin.bar "Leave to …?" window; outside — a new tab. */
    openLink(url: string): Promise<void>;
    /** Closes the mini app (like "×" on tin.bar); does nothing outside tin.bar. */
    close(): Promise<void>;
    /** Wallet or theme changed. Returns unsubscribe. */
    onChange(fn: (s: Session) => void): () => void;
    /** NFT data: `s.nft.mine()`, `item`, `ofWallet`, `collection`, `items`, `history`. */
    readonly nft: NftData;
}

export interface SessionOptions {
    network: Network;
    /** TON Connect manifest URL (used only outside tin.bar). */
    manifestUrl: string;
    /** For tests; default — `window.Tin` from https://tin.bar/tin/v1.js. */
    tin?: TinApi;
    /** tin.bar address for NFT data (`https://tin.bar`). */
    tinbarOrigin?: string;
    /** For tests: fetch of the NFT data client. */
    fetch?: typeof fetch;
}

/** Limits of tin.bar (`checkBridgeTx`), checked in both modes so the app behaves the same everywhere. */
export const TX_LIMITS = { messages: 4, validSec: 300 } as const;
const NANO_RE = /^(0|[1-9]\d{0,29})$/;

export function checkTx(tx: TinTx, nowSec = Math.floor(Date.now() / 1000)): Required<TinTx> {
    const list = tx?.messages;
    if (!Array.isArray(list) || list.length < 1 || list.length > TX_LIMITS.messages) {
        throw new WalletError('bad_params', `messages: 1 to ${TX_LIMITS.messages}`);
    }
    list.forEach((m, i) => {
        if (!m || typeof m.address !== 'string' || !m.address) throw new WalletError('bad_params', `messages[${i}].address`);
        if (typeof m.amount !== 'string' || !NANO_RE.test(m.amount)) {
            throw new WalletError('bad_params', `messages[${i}].amount: nanotons as an integer string`);
        }
    });
    const max = nowSec + TX_LIMITS.validSec;
    if (tx.validUntil !== undefined && tx.validUntil <= nowSec) throw new WalletError('bad_params', 'validUntil: already passed');
    return { validUntil: Math.min(tx.validUntil ?? max, max), messages: list };
}

export async function startSession(opts: SessionOptions): Promise<Session> {
    const tin = 'tin' in opts ? opts.tin : window.Tin;
    let inside = false;
    if (tin) {
        try {
            inside = await tin.ready();
        } catch {
            inside = false;
        }
    }
    const s = tin && inside ? tinbarSession(tin, await tin.getContext(), opts.network) : await standaloneSession(opts);
    const api = createTinbarApi({ origin: opts.tinbarOrigin, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
    (s as Mutable<Session>).nft = {
        ...api.nft,
        mine: (o = {}) => (s.wallet ? api.nft.ofWallet(s.wallet, o) : Promise.reject(new WalletError('not_signed_in'))),
    };
    return s;
}

// ---------- common ----------

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function emitter(s: Session) {
    const fns = new Set<(s: Session) => void>();
    return {
        on(fn: (s: Session) => void) {
            fns.add(fn);
            return () => void fns.delete(fn);
        },
        emit() {
            for (const fn of [...fns]) fn(s);
        },
    };
}

function toWalletError(e: unknown): WalletError {
    if (e instanceof WalletError) return e;
    const err = e as { name?: string; code?: string; message?: string } | null;
    if (err?.name === 'TinError' && err.code) return new WalletError(err.code as TinErrorCode, err.message);
    return new WalletError('internal', err?.message ?? String(e));
}

async function wrap<T>(p: Promise<T>): Promise<T> {
    try {
        return await p;
    } catch (e) {
        throw toWalletError(e);
    }
}

// ---------- inside tin.bar ----------

export function tinbarSession(tin: TinApi, context: TinContext, network: Network): Session {
    const s: Mutable<Session> = {
        mode: 'tinbar',
        context,
        lang: context.lang,
        scheme: context.theme?.scheme === 'dark' ? 'dark' : 'light',
        wallet: context.user?.wallet ?? null,
        initData: context.initData ?? null,
        async getInitData() {
            const fresh = await wrap(tin.getContext());
            s.initData = fresh.initData ?? null;
            return s.initData;
        },
        // tin.bar sends transfers to mainnet only
        wrongNetwork: network !== 'mainnet',
        canDisconnect: false,
        async connect() {
            if (s.wallet) return s.wallet;
            const { wallet } = await wrap(tin.wallet.connect());
            setWallet(wallet);
            return wallet;
        },
        async disconnect() {},
        async sendTransaction(tx) {
            if (s.wrongNetwork) throw new WalletError('wrong_network', 'tin.bar works on mainnet');
            return wrap(tin.wallet.sendTransaction(checkTx(tx)));
        },
        async openLink(url) {
            await wrap(tin.openLink(url));
        },
        async close() {
            await wrap(tin.close());
        },
        onChange: (fn) => ev.on(fn),
        nft: null as unknown as NftData, // set by startSession
    };
    const ev = emitter(s);
    const setWallet = (w: string | null) => {
        if (s.wallet === w) return;
        s.wallet = w;
        ev.emit();
    };
    tin.on('walletChanged', (d) => {
        const data = d as { wallet?: string | null; initData?: string | null } | null;
        s.initData = data?.initData ?? null;
        setWallet(data?.wallet ?? null);
    });
    tin.on('themeChanged', (d) => {
        const scheme = (d as { scheme?: string } | null)?.scheme;
        if ((scheme === 'light' || scheme === 'dark') && scheme !== s.scheme) {
            s.scheme = scheme;
            ev.emit();
        }
    });
    return s;
}

// ---------- opened on its own: TON Connect ----------

async function standaloneSession(opts: SessionOptions): Promise<Session> {
    // loaded only outside tin.bar: inside, the app does not download TON Connect at all
    const { TonConnectUI, THEME, CHAIN, UserRejectsError, toUserFriendlyAddress } = await import('@tonconnect/ui');
    const chain = opts.network === 'mainnet' ? CHAIN.MAINNET : CHAIN.TESTNET;
    const lang: 'ru' | 'en' = (navigator.language || 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en';
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const theme = () => (dark.matches ? THEME.DARK : THEME.LIGHT);
    const ui = new TonConnectUI({ manifestUrl: opts.manifestUrl, language: lang, uiPreferences: { theme: theme() } });

    const s: Mutable<Session> = {
        mode: 'standalone',
        context: null,
        lang,
        scheme: dark.matches ? 'dark' : 'light',
        wallet: null,
        initData: null,
        async getInitData() {
            return null;
        },
        wrongNetwork: false,
        canDisconnect: true,
        connect() {
            if (s.wallet) return Promise.resolve(s.wallet);
            return new Promise<string>((resolve, reject) => {
                const offStatus = ui.onStatusChange((w) => {
                    if (!w) return;
                    done();
                    readWallet();
                    resolve(s.wallet!);
                });
                const offModal = ui.onModalStateChange((st) => {
                    if (st.status === 'closed' && st.closeReason === 'action-cancelled') {
                        done();
                        reject(new WalletError('user_rejected'));
                    }
                });
                const done = () => {
                    offStatus();
                    offModal();
                };
                ui.openModal().catch((e) => {
                    done();
                    reject(toWalletError(e));
                });
            });
        },
        async disconnect() {
            if (ui.connected) await wrap(ui.disconnect());
        },
        async sendTransaction(tx) {
            if (!s.wallet) throw new WalletError('not_signed_in');
            if (s.wrongNetwork) throw new WalletError('wrong_network', `switch the wallet to ${opts.network}`);
            const { validUntil, messages } = checkTx(tx);
            try {
                const res = await ui.sendTransaction({ validUntil, network: chain, messages });
                return { boc: res.boc };
            } catch (e) {
                if (e instanceof UserRejectsError) throw new WalletError('user_rejected');
                throw toWalletError(e);
            }
        },
        async openLink(url) {
            window.open(url, '_blank', 'noopener');
        },
        async close() {},
        onChange: (fn) => ev.on(fn),
        nft: null as unknown as NftData, // set by startSession
    };
    const ev = emitter(s);

    const readWallet = () => {
        const acc = ui.wallet?.account;
        const wallet = acc ? toUserFriendlyAddress(acc.address, acc.chain === CHAIN.TESTNET) : null;
        const wrongNetwork = !!acc && acc.chain !== chain;
        if (wallet === s.wallet && wrongNetwork === s.wrongNetwork) return false;
        s.wallet = wallet;
        s.wrongNetwork = wrongNetwork;
        return true;
    };
    ui.onStatusChange(() => readWallet() && ev.emit());
    dark.addEventListener('change', () => {
        s.scheme = dark.matches ? 'dark' : 'light';
        ui.uiOptions = { uiPreferences: { theme: theme() } };
        ev.emit();
    });
    await ui.connectionRestored;
    readWallet();
    return s;
}
