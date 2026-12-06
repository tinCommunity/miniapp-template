# tin.bar mini app template

A starting point for a [tin.bar](https://tin.bar) mini app: a website that tin.bar opens in a frame at
`tin.bar/app/<slug>`. Inside tin.bar the user is already signed in with their wallet, and every transfer is
confirmed in the tin.bar window and then in the wallet: the app does not need its own wallet connection.

The app works **inside tin.bar only**. Opened anywhere else, the page shows "Open in tin.bar". For local
development `npm run dev` gives a fake tin.bar (it is not in the build).

- Vite + TypeScript, no framework
- [tin.js](https://tin.bar/tin/v1.js) bridge with types, one `Session` for the app
- language (RU/EN) and light/dark theme from tin.bar
- demo — everything an app gets from tin.bar:
  - wallet: address, **live TON balance** (`s.ton.watch`), how many messages it signs at once, `initData`;
  - **jettons** with balances (`s.jettons.mine`), scam hidden unless asked;
  - **NFTs** (`s.nft.mine`); tap one — metadata, attributes, sale, collection stats, history and its
    `get_nft_data` read for people (numbers, addresses, texts);
  - **any get-method** of any contract (`s.ton.runGetMethod`) with presets (`seqno`, `get_public_key`);
  - a test transfer of 0.01 TON with a comment to your own wallet, links, closing the app
- tests of the adapter against the real tin.js and a fake tin.bar host
- deploy to GitHub Pages

## Quick start

Use this repository as a template (**Use this template** on GitHub) or clone it, then:

```bash
npm install
cp .env.example .env.local   # optional settings
npm run dev                  # http://localhost:5173 — with a fake tin.bar
npm test
```

### Local development: the fake tin.bar

tin.bar opens published https sites only, so `npm run dev` replaces it with a fake one
(`src/tin/devTin.ts`, only in development):

- the wallet is `VITE_DEV_WALLET` from `.env.local` (empty — a guest; "Sign in" asks for an address);
- a transfer is **not sent**: it is shown in a confirm window and in the console;
- NFT data and TON (`s.ton`) are real; `initData` is null (only tin.bar signs it).

Check the real flow (tin.bar window, wallet, `initData`) on the deployed page inside tin.bar.

## Add the app to tin.bar

1. Deploy the page to a public HTTPS address (see [Deploy](#deploy-to-github-pages)).
2. Sign in on tin.bar → **My apps** (`tin.bar/me/apps`) → add the page address.
   tin.bar checks that the site opens and allows the frame, then takes the icon from `apple-touch-icon`.
3. Open `tin.bar/app/<slug>`. Put this address into `VITE_TINBAR_APP_URL`: the "Open in tin.bar" button
   on the page opened elsewhere leads there (without it — to the tin.bar app catalog).
4. The owner of an NFT collection contract can pin the app as a tile on the collection page.

Testing inside tin.bar needs the deployed page: tin.bar does not open `localhost`.

## How it works

```
index.html  ── <script src="https://tin.bar/tin/v1.js">  →  window.Tin
src/main.ts ── startSession()  ──  inside tin.bar?  ── yes → runApp(s)  (src/app.ts)
                                                    └─ no  → "Open in tin.bar"
                (npm run dev: a fake tin.bar from src/tin/devTin.ts)
```

| File | What |
| --- | --- |
| `src/tin/session.ts` | the adapter: `startSession()`, `Session`, `WalletError`, `checkTx()` |
| `src/tin/tin.d.ts` | types of tin.js v1 |
| `src/tin/api.ts` | tin.bar open API client (NFT data) — page and server |
| `server/verifyInitData.ts` | checks `initData` on your server (Node 18+, no dependencies) |
| `src/main.ts` | start: session or "Open in tin.bar"; the fake tin.bar in development |
| `src/app.ts` | the demo page — replace with your app |
| `src/tin/devTin.ts` | the fake tin.bar for `npm run dev` |
| `src/i18n.ts` | all texts, RU/EN |
| `src/config.ts` | build-time settings (`VITE_*`) |
| `public/icon.png` | app icon (tin.bar takes it as `apple-touch-icon`) — replace it |
| `test/fixtures/tin-v1.js` | copy of tin.js used by the tests — refresh it when tin.js changes |

### Session

```ts
const s = await startSession();  // null outside tin.bar

s.wallet          // 'UQ…' or null (a guest)
s.lang, s.scheme  // from tin.bar
s.context         // tin.bar context: app, platform, `from.collection` when opened from a collection
s.initData        // signed string for your server (signed in), or null
await s.getInitData();                               // a fresh one

await s.connect();                                   // tin.bar sign-in window
const { boc } = await s.sendTransaction({            // same format as TON Connect
    messages: [{ address: 'UQ…', amount: '10000000', payload: '<base64 BOC>' }],
});
await s.openLink('https://example.org');             // tin.bar asks "Leave to …?" first
await s.close();                                     // closes the mini app (tin.bar only)
s.onChange(render);                                  // wallet or theme changed
await s.nft.mine();                                  // NFT of the signed-in wallet (see NFT data)
await s.ton.runGetMethod('EQ…', 'get_method');       // contract data (see TON network)
```

Errors are `WalletError` with a `code`: `user_rejected`, `not_signed_in`, `wallet_mismatch` (another wallet is
connected than the one signed in on tin.bar), `busy` (another transfer is waiting), `bad_params`,
`rate_limited`, `timeout`, `internal`.

### Rules of tin.bar

- **Network**: tin.bar works on mainnet: the app's contracts must be on mainnet too.
- **Transfers**: 1 to `s.maxMessages` messages (what the signed-in wallet signs at once: 4 for v4 wallets, up to 32 for W5 — tin.bar learns it from the wallet; it can grow after the first transfer, `onChange` fires; more work — several transfers), amounts in nanotons as integer strings, `validUntil` at most 5 minutes ahead
  (by default 5 minutes). `Session` checks the same limits before any window. tin.bar shows the user the app
  name, domain, amounts and recipients before the wallet opens.
- **The wallet address is for display only.** Do not trust `s.wallet` on your server: anyone can call your API with
  any address. Send `initData` instead and verify it (see [Your server](#your-server-who-is-the-user)).
- **Frame**: the site must allow tin.bar to frame it — `Content-Security-Policy: frame-ancestors https://tin.bar`
  and no `X-Frame-Options: DENY/SAMEORIGIN`. GitHub Pages sends neither header, so it works as is. A
  `<meta>` CSP cannot set `frame-ancestors`: it must be an HTTP header.
- **Sandbox**: no popups, no modal dialogs (`alert`, `confirm`), no navigation of the whole tin.bar page. Use
  `s.openLink()` for external links.
- **tin.js** must be loaded as a classic `<script>` from `https://tin.bar/tin/v1.js` — it trusts only the host it was
  loaded from. Do not bundle or self-host it.

## TON network: accounts and get-methods

```ts
const acc = await s.ton.account('EQ…');     // { raw, balance (nanotons), status, lastTxLt, … }
const r = await s.ton.runGetMethod('EQ…', 'get_denomination', [{ type: 'num', value: 255 }]);
if (r.exitCode === 0) console.log(r.stack); // [{ type: 'num', value: '0x…' }, { type: 'cell', value: '<base64>' }]
```

No keys needed. The answers come from the tin.bar **warehouse**: tin.bar keeps contract states itself and runs
get-methods on its own TVM (the same answers as the network — checked on real contracts), so thousands of users of
one contract cost the network almost nothing. toncenter is only tin.bar's supplier of raw data.

When tin.bar is overloaded (`429`, `503`), tin.js waits 1, 2, 4, 8 s and asks again, up to 30 s; then
`WalletError` (`rate_limited`, `unavailable`, `network`).

Watch an account without polling (inside tin.bar): `fn` gets the state right away and on every change —
a new transaction, or the account is gone (e.g. an NFT was burned):

```ts
const stop = await s.ton.watch('EQ…', (acc) => {
    if (acc.status === 'nonexist') console.log('burned');
});
stop(); // at most 10 accounts at once
```

tin.bar checks watched accounts every 3 s and pushes the change through its own connection. In `npm run dev`
the fake tin.bar asks every 5 s instead.

Identical requests sent at once are merged; an answer lives 3 s. Account `status: 'nonexist'` — no account
(for example, a burned NFT). The stack is in the toncenter v3 format; arguments are `num` (number, bigint,
decimal or `0x` string), `cell` or `slice` (BOC base64).

## Jetton balances

```ts
const mine = await s.jettons.mine();                 // [{ symbol: 'USD₮', balance: '5000000', decimals: 6, wallet, master, … }]
const usdt = await s.jettons.of('UQ…', { master: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs' });
```

tin.bar keeps balances in its own database: the first request for a wallet loads all its jettons, then the
network-wide feed of jetton transfers and burns keeps them fresh within seconds — no request per user goes to the
network. Scam jettons are hidden (`{ scam: true }` to show them): marked by the indexer, or with a link or a site
in their name (`GRAM Unlock at …ORG`-style bait). `wallet` is the owner's jetton wallet: a jetton transfer is a
message to it (TEP-74 `0x0f8a7ea5`); tin.bar shows the user the amount with the symbol before the wallet opens.

## Your server: who is the user

Inside tin.bar a signed-in user comes with `initData` — a string signed by tin.bar, like Telegram's
`initData`. It is a JWT (`alg: EdDSA`, Ed25519, valid for 1 hour) with:

| Field | Value |
| --- | --- |
| `aud` | `tinbar:app:<your app id>` — a string for another app does not pass |
| `sub` | wallet, raw (`0:…`, lowercase) — use it as the user id |
| `wallet` | the same wallet, `UQ…` |
| `iss` | `https://tin.bar` |
| `iat`, `exp` | issued, expires (unix seconds) |
| `app`, `origin`, `net`, `jti` | app id and slug, its domain, TON network, unique id |

The page sends it to your server, the server checks it and starts its own session:

```ts
// page
const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ initData: await s.getInitData() }),
});

// server (Node 18+): server/verifyInitData.ts has no dependencies — copy it
import { verifyInitData } from './server/verifyInitData';
const user = await verifyInitData(body.initData, { appId: 17 }); // throws InitDataError if not valid
// user.raw — the wallet; create your own session for it
```

Public keys: `https://tin.bar/api/miniapps/jwks` (cache them; `verifyInitData` does). Any JWT library
with EdDSA works as well, e.g. `jose`: `jwtVerify(token, createRemoteJWKSet(url), { issuer:
'https://tin.bar', audience: 'tinbar:app:17' })`.

Your app id: tin.bar → **My apps** → **API keys**.

## Secret key (server → tin.bar API)

tin.bar → **My apps** → **API keys** → **Create a key**: `tin_sk_…`, shown once. Keep it on the
server only (an environment variable), never in page code: a request with the key from a browser is
refused (`403 key_in_browser`) — revoke such a key. A new key keeps the old ones working for a day.

```bash
curl -H "Authorization: Bearer $TINBAR_KEY" https://api.tin.bar/v1/app   # which app this key is
```

## NFT data (open API)

Read-only data about NFT, the same for the page and for your server (`src/tin/api.ts`, no
dependencies):

```ts
// page — no key
const { items, cursor } = await s.nft.mine({ limit: 20 });   // NFT of the signed-in wallet
await s.nft.ofWallet('UQ…', { collection: 'EQ…', cursor });  // any wallet, optionally by collection
await s.nft.collection('EQ…');      // name, picture, owners, market: listed, floor, volume
await s.nft.items('EQ…', { traits: ['Color:Blue'] });         // collection items by traits
await s.nft.item('EQ…');            // one NFT: metadata, owner, attributes, sale price, content URL
await s.nft.refresh('EQ…');         // re-read it from the network now (after your own transfer)
await s.nft.history('EQ…');         // transfers, newest first

// server — with the secret key: higher limit
import { createTinbarApi } from './src/tin/api';
const tinbar = createTinbarApi({ key: process.env.TINBAR_KEY });
await tinbar.nft.collection('EQ…');
```

| | Without a key (pages) | With the key (servers) |
| --- | --- | --- |
| Limit | 120 requests a minute per IP | 600 a minute per app |
| Browser | yes (CORS `*`, no cookies) | never (`403 key_in_browser`) |

Addresses come back user-friendly (`EQ…` contracts, `UQ…` wallets), `raw` is `0:hex` lowercase,
pictures are full https URLs, amounts are integer strings in the smallest units (`decimals`). Lists
return `{ items, cursor }`: pass `cursor` for the next page; `null` — the last one. Errors:
`TinbarApiError` with `code` (`not_found` — tin.bar does not have this NFT yet: try again in a minute).

Only NFT: no jettons, TON balance or get-methods. tin.bar fully knows the collections it tracks; NFT
of other collections show up after the wallet is read (at most once in 10 minutes). Ownership
changes arrive within seconds — to follow a transfer you have just sent, ask the blockchain directly.

The REST endpoints, if you do not use this client: `GET https://tin.bar/api/v1/nfts/:address`,
`/nfts/:address/history`, `/wallets/:address/nfts`, `/collections/:address`,
`/collections/:address/nfts` (`?limit=`, `?cursor=`, `?collection=`, `?trait=`).

## Pages, links and «back»

The demo has two pages — Home and **Links** (`src/links.ts`): every kind of link and how it behaves
inside tin.bar. The router is tiny (`src/router.ts`, History API); any router works the same way
(Vue Router, React Router — `pushState` / `replaceState` / `popstate` as usual).

Inside tin.bar, tin.js keeps the app's history itself: `pushState` / `replaceState` do not go into the
browser tab's history (otherwise tin.bar's «back» would walk your app even in the small window).

| What | How | Inside tin.bar |
| --- | --- | --- |
| A page of the app | `history.pushState` (`go('links/a')`) | Full screen: the tin.bar address follows (`tin.bar/app/<slug>/links/a` — a link to send), «back» and swipe walk your pages. Small window: tin.bar history is untouched. |
| Tabs, filters | `history.replaceState` | The address changes, «back» does not walk every tab. |
| Your «back» button | `history.back()` / `go(n)` | Full screen — tin.bar goes back; small window — only the app. |
| Anchor | `<a href="#section">` | A click — tin.js makes it a step of the app history (scroll, `hashchange`). `location.hash = …` in code goes past tin.js into the tab history: do not switch pages with it. |
| Another site | `s.openLink(url)` | tin.bar asks and opens a new browser tab. A plain `<a target="_blank">` does not open (no pop-ups in the frame). |
| A tin.bar page | `s.openLink('https://tin.bar/…')` | tin.bar opens it itself; the app minimizes and keeps working. |
| Another HTML page | plain `<a href>` | The app loads again (state lost), the step goes past tin.js. Prefer `pushState`. |

A link to a place in the app — `https://tin.bar/app/<slug>/links/a` — opens the app at
`<your url>/links/a`. On GitHub Pages such paths have no file: `public/404.html` sends them to the app
as `?p=/links/a`, `restoreFrom404()` puts the path back (set `keep = 0` there for a user page or a
domain at the root).

## Deploy to GitHub Pages

One time: repository **Settings → Pages → Source: Deploy from a branch → `gh-pages`, `/ (root)`**.

```bash
npm run deploy   # builds and pushes dist/ to the gh-pages branch
```

The page is at `https://<owner>.github.io/<repo>/` a minute or two later.

## License

MIT
