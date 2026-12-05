import './polyfills';
import './style.css';
import { beginCell, toNano } from '@ton/core';
import { EXPLORER, MANIFEST_URL, NETWORK, TINBAR_APP_URL, TINBAR_ORIGIN } from './config';
import { pickLang } from './i18n';
import type { Amount, Nft } from './tin/api';
import { startSession, WalletError, type Session } from './tin/session';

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

const s = await startSession({ network: NETWORK, manifestUrl: MANIFEST_URL, tinbarOrigin: TINBAR_ORIGIN });
const T = pickLang(s.lang);
document.documentElement.lang = s.lang;

// ---------- layout ----------
const app = document.getElementById('app')!;
const header = $('header');
const badge = $('span', 'badge', s.mode === 'tinbar' ? T.modeTinbar : T.modeStandalone);
header.append($('h1', '', T.title), $('p', 'muted', T.subtitle), badge);
if (s.mode === 'standalone' && TINBAR_APP_URL) {
    const a = $('a', 'link', T.openInTinbar);
    a.href = TINBAR_APP_URL;
    header.append(a);
}

const walletBox = $('section', 'card');
const sendBox = $('section', 'card');
const sendBtn = $('button', 'btn', T.send(TEST_AMOUNT));
const status = $('p', 'status');
sendBox.append($('h2', '', T.sendTitle), $('p', 'muted small', T.sendHint(TEST_AMOUNT)), sendBtn, status);
const nftBox = $('section', 'card');
const nftGrid = $('div', 'nft-grid');
const moreBtn = $('button', 'btn secondary', T.more);
nftBox.append($('h2', '', T.myNfts), $('p', 'muted small', T.nftHint), nftGrid, moreBtn);
app.append(header, walletBox, nftBox, sendBox);

/** Amount in whole units: `1500000000` with 9 decimals → `1.5`. */
function fmtAmount(a: Amount): string {
    const base = 10n ** BigInt(a.decimals);
    const v = BigInt(a.amount);
    const frac = (v % base).toString().padStart(a.decimals, '0').replace(/0+$/, '').slice(0, 4);
    return `${v / base}${frac ? `.${frac}` : ''} ${a.symbol}`;
}

function nftTile(n: Nft): HTMLElement {
    const tile = $('div', 'nft');
    const img = $('img');
    img.alt = '';
    img.loading = 'lazy';
    if (n.media.thumb) img.src = n.media.thumb;
    tile.append(img, $('span', 'nft-name', n.name ?? `#${n.index}`));
    const price = n.sale?.prices[0];
    if (price) tile.append($('span', 'muted small', T.onSale(fmtAmount(price))));
    return tile;
}

let nftCursor: string | null = null;
let nftOf: string | null = null;
async function loadNfts(more = false) {
    if (!s.wallet) {
        nftBox.hidden = true;
        return;
    }
    if (!more && nftOf === s.wallet) return; // already shown for this wallet
    nftBox.hidden = false;
    moreBtn.disabled = true;
    try {
        if (!more) {
            nftOf = s.wallet;
            nftGrid.replaceChildren();
        }
        const page = await s.nft.mine({ limit: 12, ...(more && nftCursor ? { cursor: nftCursor } : {}) });
        nftCursor = page.cursor;
        nftGrid.append(...page.items.map(nftTile));
        if (!nftGrid.children.length) nftGrid.append($('p', 'muted', T.noNfts));
    } catch (e) {
        nftGrid.append($('p', 'err', `${T.error} ${(e as Error).message}`));
    } finally {
        moreBtn.hidden = !nftCursor;
        moreBtn.disabled = false;
    }
}
moreBtn.onclick = () => loadNfts(true);

if (s.mode === 'tinbar') {
    const box = $('section', 'card');
    const pre = $('pre', 'small', JSON.stringify(s.context, null, 2));
    const row = $('div', 'row');
    const linkBtn = $('button', 'btn secondary', T.openLink);
    const closeBtn = $('button', 'btn secondary', T.close);
    linkBtn.onclick = () => s.openLink('https://ton.org').catch(showError);
    closeBtn.onclick = () => s.close().catch(showError);
    row.append(linkBtn, closeBtn);
    box.append($('h2', '', T.context), pre, row);
    app.append(box);
}

// ---------- state ----------
function render() {
    document.documentElement.dataset.theme = s.scheme;
    walletBox.replaceChildren($('h2', '', T.wallet));
    if (s.wallet) {
        const a = $('a', 'mono', short(s.wallet));
        a.href = `${EXPLORER}/${s.wallet}`;
        a.target = '_blank';
        a.rel = 'noopener';
        a.title = s.wallet;
        a.onclick = (e) => {
            e.preventDefault();
            s.openLink(a.href).catch(showError);
        };
        walletBox.append(a);
        if (s.canDisconnect) {
            const out = $('button', 'btn secondary', T.signOut);
            out.onclick = () => s.disconnect().catch(showError);
            walletBox.append(out);
        }
    } else {
        const btn = $('button', 'btn', T.signIn);
        btn.onclick = () => s.connect().catch(showError);
        walletBox.append($('p', 'muted', T.guest), btn);
    }
    if (s.wrongNetwork) walletBox.append($('p', 'warn', T.wrongNetwork(NETWORK)));
    sendBtn.disabled = !s.wallet || s.wrongNetwork;
    void loadNfts();
}

function showStatus(text: string, kind: '' | 'ok' | 'warn' | 'err' = '') {
    status.className = `status ${kind}`;
    status.textContent = text;
}

function showError(e: unknown) {
    const code = e instanceof WalletError ? e.code : 'internal';
    if (code === 'user_rejected') showStatus(T.rejected, 'warn');
    else if (code === 'busy') showStatus(T.busy, 'warn');
    else if (code === 'wallet_mismatch') showStatus(T.mismatch, 'err');
    else showStatus(`${T.error} ${(e as Error).message}`, 'err');
}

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

s.onChange(render);
render();
