// The demo page: everything a mini app gets from tin.bar — wallet, live TON balance, jettons, NFTs with
// metadata, collection, history and get_nft_data, any get-method, a test transfer. Replace with your app.
// Runs inside tin.bar (or the fake one in development).
import { Address, beginCell, Cell, toNano } from '@ton/core';
import { EXPLORER } from './config';
import { pickLang, type Texts } from './i18n';
import type { Amount, Jetton, Nft } from './tin/api';
import { WalletError, type Session } from './tin/session';
import { mountLinks } from './links';
import { current, onRoute, routeLink } from './router';
import type { TinAccount, TinGetMethodResult, TinStackArg, TinStackItem } from './tin/tin';

const TEST_AMOUNT = '0.01';

const $ = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

/** Text comment as a message payload (op 0 + UTF-8 text). */
const commentPayload = (text: string) =>
    beginCell().storeUint(0, 32).storeStringTail(text).endCell().toBoc().toString('base64');

/** Smallest units → whole: `1500000000`, 9 → `1.5` (up to `maxFrac` digits). */
export function fmtUnits(units: string | bigint, decimals: number, maxFrac = 4): string {
    const v = BigInt(units);
    const neg = v < 0n;
    const u = neg ? -v : v;
    const base = 10n ** BigInt(decimals);
    const frac = (u % base).toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
    return `${neg ? '-' : ''}${(u / base).toLocaleString('en-US').replace(/,/g, ' ')}${frac ? `.${frac}` : ''}`;
}
const fmtAmount = (a: Amount) => `${fmtUnits(a.amount, a.decimals)} ${a.symbol}`;

/** One get-method stack item for people: numbers in decimal, addresses, texts; otherwise the BOC. */
export function readStackItem(item: TinStackItem): string {
    if (item.type === 'num' && typeof item.value === 'string') {
        const v = item.value.startsWith('-') ? -BigInt(item.value.slice(1)) : BigInt(item.value);
        return `${v} (${item.value})`;
    }
    if (item.type === 'cell' && typeof item.value === 'string') {
        try {
            const cell = Cell.fromBase64(item.value);
            const s = cell.beginParse();
            if (s.remainingBits === 267 && !s.remainingRefs) {
                const a = s.loadAddressAny();
                if (a instanceof Address) return `address ${a.toString({ bounceable: true })}`;
            }
            if (cell.bits.length === 2 && !cell.refs.length) return 'address none';
            const text = cell.beginParse().loadStringTail();
            if (/^[\x20-\x7e -￿]+$/.test(text)) return `text «${text}»`;
        } catch {
            /* not an address or a text */
        }
        return `cell ${item.value.length > 60 ? `${item.value.slice(0, 60)}…` : item.value}`;
    }
    return `${item.type} ${JSON.stringify(item.value)}`.slice(0, 200);
}

/** `num:255`, `cell:te6…`, `slice:te6…` — one argument per line. */
export function parseArgs(text: string): TinStackArg[] {
    return text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
            const i = l.indexOf(':');
            const type = l.slice(0, i);
            if (i < 1 || (type !== 'num' && type !== 'cell' && type !== 'slice')) throw new Error(`num: | cell: | slice: — ${l}`);
            return { type, value: l.slice(i + 1).trim() };
        });
}

/** When the tin.bar `initData` (JWT) expires: `exp` from its payload. */
function initDataExpiry(jwt: string | null): Date | null {
    try {
        const part = jwt?.split('.')[1];
        if (!part) return null;
        const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
        return json.exp ? new Date(json.exp * 1000) : null;
    } catch {
        return null;
    }
}

export function runApp(s: Session): void {
    const T: Texts = pickLang(s.lang);
    const app = document.getElementById('app')!;

    const section = (title: string, hint?: string) => {
        const box = $('section', 'card');
        box.append($('h2', '', title));
        if (hint) box.append($('p', 'muted small', hint));
        return box;
    };
    const kv = (rows: [string, string | Node][]) => {
        const dl = $('dl', 'kv');
        for (const [k, v] of rows) {
            const dd = $('dd');
            dd.append(v);
            dl.append($('dt', '', k), dd);
        }
        return dl;
    };
    const link = (href: string, text: string) => {
        const a = $('a', 'mono', text);
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener';
        a.onclick = (e) => {
            e.preventDefault();
            s.openLink(href).catch(showError);
        };
        return a;
    };
    const errText = (e: unknown) => `${T.error} ${(e as Error).message}`;

    // ---------- layout ----------
    const header = $('header');
    header.append($('h1', '', T.title), $('p', 'muted', T.subtitle));
    const walletBox = section(T.wallet);
    const jettonBox = section(T.jettons, T.jettonsHint);
    const nftBox = section(T.myNfts, T.nftHint);
    const getBox = section(T.getTitle, T.getHint);
    const sendBox = section(T.sendTitle, T.sendHint(TEST_AMOUNT));
    const ctxBox = section(T.context);
    // pages: home (this demo) and "Links" (every kind of link, src/links.ts) — src/router.ts
    const nav = $('nav', 'row');
    const homePage = $('div', 'page');
    homePage.append(walletBox, jettonBox, nftBox, getBox, sendBox, ctxBox);
    const linksPage = $('div', 'page');
    app.append(header, nav, homePage, linksPage);
    mountLinks(linksPage, s, T, showError);
    const renderNav = () => {
        const onLinks = current().path.startsWith('links');
        homePage.hidden = onLinks;
        linksPage.hidden = !onLinks;
        nav.replaceChildren(
            routeLink('', T.navHome, onLinks ? 'btn small secondary' : 'btn small'),
            routeLink('links', T.navLinks, onLinks ? 'btn small' : 'btn small secondary'),
        );
    };
    onRoute(renderNav);
    renderNav();

    // ---------- wallet: address, live TON balance, limits ----------
    const walletBody = $('div', 'stack');
    walletBox.append(walletBody);
    let watched: string | null = null;
    let stopWatch: (() => void) | null = null;
    let account: TinAccount | null = null;
    let accountError: string | null = null;

    function renderWallet() {
        walletBody.replaceChildren();
        if (!s.wallet) {
            const btn = $('button', 'btn', T.signIn);
            btn.onclick = () => s.connect().catch(showError);
            walletBody.append($('p', 'muted', T.guest), btn);
            return;
        }
        const exp = initDataExpiry(s.initData);
        walletBody.append(
            kv([
                [T.address, link(`${EXPLORER}/${s.wallet}`, short(s.wallet))],
                [T.balance, account ? `${fmtUnits(account.balance, 9)} TON` : accountError ?? T.loading],
                [T.status, account ? account.status : '…'],
                [T.lastTx, account?.lastTxLt ?? '—'],
                [T.maxMessages, T.maxMessagesValue(s.maxMessages)],
                [T.initData, exp ? T.initDataUntil(exp.toLocaleTimeString(s.lang)) : T.initDataNone],
            ]),
            $('p', 'muted small', T.balanceLive),
        );
    }

    async function watchWallet() {
        if (s.wallet === watched) return;
        stopWatch?.();
        stopWatch = null;
        account = null;
        accountError = null;
        watched = s.wallet;
        if (!s.wallet) return renderWallet();
        const mine = s.wallet;
        renderWallet();
        try {
            // the state right away, then every change of the account (no polling)
            const stop = await s.ton.watch(mine, (acc) => {
                if (watched !== mine) return;
                account = acc;
                renderWallet();
            });
            if (watched === mine) stopWatch = stop;
            else stop();
        } catch (e) {
            // watching is limited (10 accounts per app) — one read instead
            try {
                account = await s.ton.account(mine);
            } catch (e2) {
                accountError = errText(e2 ?? e);
            }
            renderWallet();
        }
    }

    // ---------- jettons ----------
    const jettonList = $('div', 'rows');
    const scamToggle = $('label', 'small muted check');
    const scamBox = $('input');
    scamBox.type = 'checkbox';
    scamToggle.append(scamBox, document.createTextNode(` ${T.showScam}`));
    jettonBox.append(jettonList, scamToggle);
    let jettonsOf: string | null = null;

    function jettonRow(j: Jetton) {
        const row = $('div', 'row-item');
        const img = $('img', 'icon');
        img.alt = '';
        if (j.image) img.src = j.image;
        img.onerror = () => img.removeAttribute('src'); // the source has no picture (404): an empty circle
        const text = $('div', 'grow');
        text.append($('strong', '', j.symbol ?? short(j.master)), $('span', 'muted small', j.name ?? ''));
        row.append(img, text, $('span', 'amount', fmtUnits(j.balance, j.decimals)));
        if (j.scam) row.append($('span', 'badge warn', T.scam));
        return row;
    }

    async function loadJettons(force = false) {
        if (!s.wallet) {
            jettonBox.hidden = true;
            return;
        }
        if (!force && jettonsOf === s.wallet) return;
        jettonsOf = s.wallet;
        jettonBox.hidden = false;
        jettonList.replaceChildren($('p', 'muted', T.loading));
        try {
            const list = await s.jettons.mine({ scam: scamBox.checked });
            jettonList.replaceChildren(...(list.length ? list.map(jettonRow) : [$('p', 'muted', T.noJettons)]));
        } catch (e) {
            jettonList.replaceChildren($('p', 'err', errText(e)));
        }
    }
    scamBox.onchange = () => void loadJettons(true);

    // ---------- NFTs: grid → details ----------
    const nftGrid = $('div', 'nft-grid');
    const moreBtn = $('button', 'btn secondary', T.more);
    const detail = $('div', 'detail');
    detail.hidden = true;
    nftBox.append(nftGrid, moreBtn, detail);
    let nftCursor: string | null = null;
    let nftOf: string | null = null;
    let openNft: string | null = null;

    function nftTile(n: Nft): HTMLElement {
        const tile = $('button', 'nft');
        tile.type = 'button';
        const img = $('img');
        img.alt = '';
        img.loading = 'lazy';
        if (n.media.thumb) img.src = n.media.thumb;
        img.onerror = () => img.removeAttribute('src');
        tile.append(img, $('span', 'nft-name', n.name ?? `#${n.index}`));
        const price = n.sale?.prices[0];
        if (price) tile.append($('span', 'muted small', T.onSale(fmtAmount(price))));
        tile.onclick = () => void showNft(n.address);
        return tile;
    }

    async function loadNfts(more = false) {
        if (!s.wallet) {
            nftBox.hidden = true;
            return;
        }
        if (!more && nftOf === s.wallet) return;
        nftBox.hidden = false;
        moreBtn.disabled = true;
        try {
            if (!more) {
                nftOf = s.wallet;
                nftGrid.replaceChildren();
                detail.hidden = true;
            }
            const page = await s.nft.mine({ limit: 12, ...(more && nftCursor ? { cursor: nftCursor } : {}) });
            nftCursor = page.cursor;
            nftGrid.append(...page.items.map(nftTile));
            if (!nftGrid.children.length) nftGrid.append($('p', 'muted', T.noNfts));
        } catch (e) {
            nftGrid.append($('p', 'err', errText(e)));
        } finally {
            moreBtn.hidden = !nftCursor;
            moreBtn.disabled = false;
        }
    }
    moreBtn.onclick = () => loadNfts(true);

    /** Everything about one NFT: tin.bar data (metadata, sale, collection, history) and the contract itself. */
    async function showNft(address: string) {
        openNft = address;
        detail.hidden = false;
        detail.replaceChildren($('p', 'muted', T.loading));
        detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        const [item, history, chain] = await Promise.allSettled([
            s.nft.item(address),
            s.nft.history(address, { limit: 5 }),
            s.ton.runGetMethod(address, 'get_nft_data'),
        ]);
        if (openNft !== address) return;
        detail.replaceChildren();
        const close = $('button', 'link-btn', '×');
        close.onclick = () => (detail.hidden = true);
        detail.append(close);
        if (item.status === 'rejected') {
            detail.append($('p', 'err', errText(item.reason)));
            return;
        }
        const n = item.value;
        const head = $('div', 'detail-head');
        const img = $('img');
        img.alt = '';
        if (n.media.large ?? n.media.thumb) img.src = (n.media.large ?? n.media.thumb)!;
        const title = $('div', 'stack');
        title.append($('h3', '', n.name ?? `#${n.index}`), $('span', 'muted small', n.collection.name ?? ''));
        head.append(img, title);
        detail.append(head);
        if (n.description) detail.append($('p', 'small', n.description));
        if (n.attributes.length) {
            const chips = $('div', 'chips');
            for (const a of n.attributes) chips.append($('span', 'badge', `${a.type}: ${a.value}`));
            detail.append(chips);
        }
        detail.append(
            kv([
                [T.address, link(`${EXPLORER}/${n.address}`, short(n.address))],
                [T.index, n.index],
                [T.owner, n.owner ? link(`${EXPLORER}/${n.owner}`, short(n.owner)) : T.burned],
                [T.sale, n.sale ? n.sale.prices.map(fmtAmount).join(' / ') || n.sale.kind : '—'],
                [T.content, n.content ? link(n.content, n.content.split('/').slice(-2).join('/')) : '—'],
            ]),
        );

        // collection: tin.bar index (counts, market)
        const col = $('div', 'stack');
        detail.append($('h4', '', T.collection), col);
        s.nft
            .collection(n.collection.address)
            .then((c) =>
                col.replaceChildren(
                    kv([
                        [T.name, c.name ?? '—'],
                        [T.items, `${c.itemsCount}${c.total ? ` / ${c.total}` : ''}`],
                        [T.owners, String(c.ownersCount ?? '—')],
                        [T.floor, c.market?.floors.map(fmtAmount).join(' / ') || '—'],
                        [T.volume, c.market?.volumes.map(fmtAmount).join(' / ') || '—'],
                    ]),
                ),
            )
            .catch((e) => col.replaceChildren($('p', 'err small', errText(e))));

        // history: tin.bar index
        detail.append($('h4', '', T.historyTitle));
        if (history.status === 'fulfilled' && history.value.transfers.length) {
            const list = $('div', 'rows');
            for (const t of history.value.transfers) {
                list.append(
                    $(
                        'div',
                        'small',
                        `${new Date(t.at).toLocaleString(s.lang)} · ${t.from ? short(t.from) : T.minted} → ${t.to ? short(t.to) : T.burned}`,
                    ),
                );
            }
            detail.append(list);
        } else detail.append($('p', 'muted small', history.status === 'rejected' ? errText(history.reason) : '—'));

        // the contract itself: get_nft_data on the tin.bar TVM
        detail.append($('h4', '', 'get_nft_data'), stackView(chain));

        const refresh = $('button', 'btn secondary', T.refresh);
        refresh.onclick = () =>
            s.nft
                .refresh(n.address)
                .then(() => setTimeout(() => void showNft(n.address), 3000))
                .catch(showError);
        detail.append(refresh);
    }

    function stackView(r: PromiseSettledResult<TinGetMethodResult>): HTMLElement {
        const box = $('div', 'stack');
        if (r.status === 'rejected') {
            box.append($('p', 'err small', errText(r.reason)));
            return box;
        }
        box.append($('p', 'muted small', T.getResult(r.value.exitCode, r.value.gasUsed)));
        const ol = $('ol', 'stack-items');
        for (const it of r.value.stack) ol.append($('li', 'mono small', readStackItem(it)));
        box.append(ol);
        return box;
    }

    // ---------- any get-method ----------
    const addrIn = $('input', 'field');
    addrIn.placeholder = 'EQ… / UQ…';
    const methodIn = $('input', 'field');
    methodIn.placeholder = 'seqno';
    const argsIn = $('textarea', 'field');
    argsIn.rows = 2;
    argsIn.placeholder = 'num:255\ncell:te6cc…';
    const presets = $('div', 'row');
    const runBtn = $('button', 'btn', T.run);
    const getOut = $('div', 'stack');
    getBox.append(
        $('label', 'small muted', T.contract),
        addrIn,
        $('label', 'small muted', T.method),
        methodIn,
        $('label', 'small muted', T.args),
        argsIn,
        presets,
        runBtn,
        getOut,
    );
    const preset = (label: string, address: () => string | null, method: string) => {
        const b = $('button', 'btn secondary small', label);
        b.onclick = () => {
            addrIn.value = address() ?? '';
            methodIn.value = method;
            argsIn.value = '';
            void runGet();
        };
        presets.append(b);
    };
    preset(T.presetSeqno, () => s.wallet, 'seqno');
    preset(T.presetKey, () => s.wallet, 'get_public_key');
    preset(T.presetNft, () => openNft, 'get_nft_data');

    async function runGet() {
        const address = addrIn.value.trim();
        const method = methodIn.value.trim();
        if (!address || !method) return;
        runBtn.disabled = true;
        getOut.replaceChildren($('p', 'muted', T.loading));
        try {
            const args = parseArgs(argsIn.value);
            const [acc, res] = await Promise.allSettled([s.ton.account(address), s.ton.runGetMethod(address, method, args)]);
            getOut.replaceChildren();
            if (acc.status === 'fulfilled') {
                getOut.append(
                    $('p', 'muted small', `${acc.value.status} · ${fmtUnits(acc.value.balance, 9)} TON · lt ${acc.value.lastTxLt ?? '—'}`),
                );
            }
            getOut.append(stackView(res));
        } catch (e) {
            getOut.replaceChildren($('p', 'err', errText(e)));
        } finally {
            runBtn.disabled = false;
        }
    }
    runBtn.onclick = () => void runGet();

    // ---------- test transfer ----------
    const sendBtn = $('button', 'btn', T.send(TEST_AMOUNT));
    const status = $('p', 'status');
    sendBox.append(sendBtn, status);
    sendBtn.onclick = async () => {
        if (!s.wallet) return;
        sendBtn.disabled = true;
        showStatus(T.confirm);
        try {
            await s.sendTransaction({
                messages: [{ address: s.wallet, amount: toNano(TEST_AMOUNT).toString(), payload: commentPayload(T.comment) }],
            });
            showStatus(T.sent, 'ok');
        } catch (e) {
            showError(e);
        } finally {
            render();
        }
    };

    function showStatus(text: string, kind: '' | 'ok' | 'warn' | 'err' = '') {
        status.className = `status ${kind}`;
        status.textContent = text;
    }

    function showError(e: unknown) {
        const code = e instanceof WalletError ? e.code : 'internal';
        if (code === 'user_rejected') showStatus(T.rejected, 'warn');
        else if (code === 'busy') showStatus(T.busy, 'warn');
        else if (code === 'wallet_mismatch') showStatus(T.mismatch, 'err');
        else showStatus(errText(e), 'err');
    }

    // ---------- context, links ----------
    const pre = $('pre', 'small');
    const row = $('div', 'row');
    const linkBtn = $('button', 'btn secondary', T.openLink);
    const closeBtn = $('button', 'btn secondary', T.close);
    linkBtn.onclick = () => s.openLink('https://ton.org').catch(showError);
    closeBtn.onclick = () => s.close().catch(showError);
    row.append(linkBtn, closeBtn);
    ctxBox.append(pre, row);

    // ---------- state ----------
    function render() {
        document.documentElement.dataset.theme = s.scheme;
        pre.textContent = JSON.stringify({ ...s.context, user: s.wallet ? { wallet: s.wallet, maxMessages: s.maxMessages } : null }, null, 2);
        sendBtn.disabled = !s.wallet;
        sendBox.hidden = !s.wallet;
        if (!addrIn.value && s.wallet) {
            addrIn.value = s.wallet;
            methodIn.value = 'seqno';
        }
        renderWallet();
        void watchWallet();
        void loadJettons();
        void loadNfts();
    }

    s.onChange(render);
    render();
}
