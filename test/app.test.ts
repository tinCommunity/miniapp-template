// @vitest-environment happy-dom
// The demo page on a fake session: wallet with a live balance, jettons, NFT details with get_nft_data,
// any get-method; stack items read for people (real answers of the tin.bar warehouse).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fmtUnits, parseArgs, readStackItem, runApp } from '../src/app';
import type { Nft } from '../src/tin/api';
import type { Session } from '../src/tin/session';
import type { TinAccount } from '../src/tin/tin';

const USER = 'UQC-bnbQqpW3dg35X9QWE_LmG__RrF1DYiiErmGsJFVr9BIW';
const NFT = 'EQAolFQAmCNjAxodYtMVn6kJpUnfx0IZEMps2IXBH_48wXRq';
/** get_nft_data of a real voucher (05.12.2026): init, index 19, collection, owner, content "1.json". */
const NFT_DATA = {
    exitCode: 0,
    gasUsed: 1385,
    stack: [
        { type: 'num', value: '-0x1' },
        { type: 'num', value: '0x13' },
        { type: 'cell', value: 'te6cckEBAQEAJAAAQ4Adw6Ixkx3BD3Ete/GQyQZwjDwbdNEBVbYYGtwYJ3k2sBAqSLbC' },
        { type: 'cell', value: 'te6cckEBAQEAJAAAQ4AXzc7aFVK27sG/K/qCwn5cw3/6NYuobEUQlcw1hIqtfpAKmuUh' },
        { type: 'cell', value: 'te6cckEBAQEACAAADDEuanNvbv2J+Co=' },
    ],
};

describe('reading a get-method answer', () => {
    it('numbers in decimal, addresses, texts, addr_none', () => {
        const r = NFT_DATA.stack.map(readStackItem);
        expect(r[0]).toBe('-1 (-0x1)');
        expect(r[1]).toBe('19 (0x13)');
        expect(r[2]).toBe('address EQDuHRGMmO4Ie4lr34yGSDOEYeDbpogKrbDA1uDBO8m1gGEm');
        expect(r[3]).toMatch(/^address EQC-bnbQ/);
        expect(r[4]).toBe('text «1.json»');
        expect(readStackItem({ type: 'cell', value: 'te6cckEBAQEAAwAAASCUQYZV' })).toBe('address none');
    });

    it('arguments: num/cell/slice per line; anything else — an error', () => {
        expect(parseArgs('num:255\n\n cell:te6 ')).toEqual([
            { type: 'num', value: '255' },
            { type: 'cell', value: 'te6' },
        ]);
        expect(() => parseArgs('int:1')).toThrow(/num/);
    });

    it('amounts', () => {
        expect(fmtUnits('2230795000', 6)).toBe('2 230.795');
        expect(fmtUnits('1500000000', 9)).toBe('1.5');
    });
});

const nft = {
    address: NFT,
    raw: '0:28',
    collection: { address: 'EQDuHRGMmO4Ie4lr34yGSDOEYeDbpogKrbDA1uDBO8m1gGEm', name: 'Gumcoin Vouchers' },
    index: '19',
    name: '5 000 GUM Voucher',
    description: null,
    media: { thumb: null, large: null, animation: null },
    attributes: [{ type: 'Value', value: '5000' }],
    owner: USER,
    sale: null,
    content: 'https://cdn.gumcoin.org/vouchers/1.json',
    nsfw: false,
    scam: false,
    updatedAt: '',
} as unknown as Nft;

function session() {
    let push: ((a: TinAccount) => void) | null = null;
    const acc = (balance: string): TinAccount => ({
        raw: '0:be',
        balance,
        status: 'active',
        lastTxLt: '100',
        lastTxHash: null,
        codeHash: null,
    });
    const runGetMethod = vi.fn(async (_a: string, method: string) =>
        method === 'seqno' ? { exitCode: 0, gasUsed: 300, stack: [{ type: 'num', value: '0x2a' }] } : NFT_DATA,
    );
    const s = {
        context: { v: 1, app: { slug: 'demo', name: 'Demo' }, user: { wallet: USER, maxMessages: 32 }, lang: 'ru' },
        lang: 'ru',
        scheme: 'dark',
        wallet: USER,
        maxMessages: 32,
        initData: null,
        onChange: () => () => {},
        connect: async () => USER,
        openLink: async () => {},
        close: async () => {},
        sendTransaction: async () => ({ boc: 'x' }),
        jettons: {
            mine: vi.fn(async (o: { scam?: boolean }) => [
                { master: 'EQm', wallet: 'EQw', balance: '2230795000', symbol: 'USD₮', name: 'Tether USD', decimals: 6, image: null, scam: false, nsfw: false },
                ...(o.scam ? [{ master: 'EQs', wallet: 'EQx', balance: '1', symbol: 'FREE', name: 'claim.com', decimals: 9, image: null, scam: true, nsfw: false }] : []),
            ]),
        },
        nft: {
            mine: async () => ({ items: [nft], cursor: null }),
            item: async () => nft,
            history: async () => ({ transfers: [{ from: null, to: USER, at: '2026-12-01T10:00:00Z' }], cursor: null }),
            collection: async () => ({ name: 'Gumcoin Vouchers', itemsCount: 45, total: null, ownersCount: 3, market: null }),
            refresh: async () => ({ queued: true }),
        },
        ton: {
            account: async () => acc('5000000000'),
            runGetMethod,
            watch: async (_a: string, fn: (a: TinAccount) => void) => {
                push = fn;
                fn(acc('1500000000'));
                return () => (push = null);
            },
            jettons: async () => ({ items: [] }),
        },
    } as unknown as Session;
    return { s, push: (b: string) => push?.(acc(b)), runGetMethod };
}

const settle = () => new Promise((r) => setTimeout(r, 20));
let root: HTMLElement;
beforeEach(() => {
    document.body.innerHTML = '<main id="app"></main>';
    root = document.getElementById('app')!;
    HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(() => vi.restoreAllMocks());

describe('the demo page', () => {
    it('wallet: live balance, wallet limit; jettons with the scam switch', async () => {
        const { s, push } = session();
        runApp(s);
        await settle();
        expect(root.textContent).toContain('1.5 TON');
        expect(root.textContent).toContain('до 32 (кошелёк W5)');
        push('2500000000');
        expect(root.textContent).toContain('2.5 TON');
        expect(root.textContent).toContain('USD₮');
        expect(root.textContent).toContain('2 230.795');
        expect(root.textContent).not.toContain('FREE');
        const box = root.querySelector<HTMLInputElement>('.check input')!;
        box.checked = true;
        box.dispatchEvent(new Event('change'));
        await settle();
        expect(root.textContent).toContain('FREE');
    });

    it('NFT details: metadata, collection, history and get_nft_data read for people', async () => {
        const { s } = session();
        runApp(s);
        await settle();
        root.querySelector<HTMLButtonElement>('.nft')!.click();
        await settle();
        const d = root.querySelector('.detail')!.textContent!;
        expect(d).toContain('5 000 GUM Voucher');
        expect(d).toContain('Value: 5000');
        expect(d).toContain('vouchers/1.json');
        expect(d).toContain('Владельцев3');
        expect(d).toContain('выпуск →');
        expect(d).toContain('19 (0x13)');
        expect(d).toContain('text «1.json»');
    });

    it('any get-method: prefilled with my wallet, preset runs it', async () => {
        const { s, runGetMethod } = session();
        runApp(s);
        await settle();
        const presets = [...root.querySelectorAll<HTMLButtonElement>('section .btn.small')];
        presets[0]!.click(); // seqno of my wallet
        await settle();
        expect(runGetMethod).toHaveBeenCalledWith(USER, 'seqno', []);
        expect(root.textContent).toContain('42 (0x2a)');
        expect(root.textContent).toContain('код выхода 0 (успех)');
    });
});
