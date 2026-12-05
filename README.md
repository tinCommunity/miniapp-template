# tin.bar mini app template

A starting point for a [tin.bar](https://tin.bar) mini app: a website that tin.bar opens in a frame at
`tin.bar/app/<slug>`. Inside tin.bar the user is already signed in with their wallet, and every transfer is
confirmed in the tin.bar window and then in the wallet: the app does not need its own wallet connection.

The same page also works when it is opened on its own: then it connects the wallet through TON Connect.
The app code does not care which mode it is in: it talks to one `Session`.

- Vite + TypeScript, no framework
- [tin.js](https://tin.bar/tin/v1.js) bridge with types, wallet adapter with TON Connect fallback
- language (RU/EN) and light/dark theme from tin.bar
- demo: wallet, sign-in, a test transfer of 0.01 TON with a comment to your own wallet, links, closing the app
- tests of the adapter against the real tin.js and a fake tin.bar host
- deploy to GitHub Pages

## Quick start

Use this repository as a template (**Use this template** on GitHub) or clone it, then:

```bash
npm install
cp .env.example .env.local   # optional settings
npm run dev                  # http://localhost:5173 — opened on its own, TON Connect mode
npm test
```

## Add the app to tin.bar

1. Deploy the page to a public HTTPS address (see [Deploy](#deploy-to-github-pages)).
2. Sign in on tin.bar → **My apps** (`tin.bar/me/apps`) → add the page address.
   tin.bar checks that the site opens and allows the frame, then takes the icon from `apple-touch-icon`.
3. Open `tin.bar/app/<slug>`. Put this address into `VITE_TINBAR_APP_URL` so the standalone page shows
   an "Open in tin.bar" link.
4. The owner of an NFT collection contract can pin the app as a tile on the collection page.

Testing inside tin.bar needs the deployed page: tin.bar does not open `localhost`.

## How it works

```
index.html  ── <script src="https://tin.bar/tin/v1.js">  →  window.Tin
src/main.ts ── startSession()  ──  inside tin.bar?  ── yes → tin.js (bridge to tin.bar)
                                                    └─ no  → TON Connect (loaded only now)
```

| File | What |
| --- | --- |
| `src/tin/session.ts` | the adapter: `startSession()`, `Session`, `WalletError`, `checkTx()` |
| `src/tin/tin.d.ts` | types of tin.js v1 |
| `server/verifyInitData.ts` | checks `initData` on your server (Node 18+, no dependencies) |
| `src/main.ts` | the demo page — replace with your app |
| `src/i18n.ts` | all texts, RU/EN |
| `src/config.ts` | build-time settings (`VITE_*`) |
| `public/tonconnect-manifest.json` | TON Connect manifest for the standalone mode: set `url` and `iconUrl` to your site |
| `public/icon.png` | app icon (tin.bar and TON Connect) — replace it |
| `test/fixtures/tin-v1.js` | copy of tin.js used by the tests — refresh it when tin.js changes |

### Session

```ts
const s = await startSession({ network: 'mainnet', manifestUrl });

s.mode            // 'tinbar' | 'standalone'
s.wallet          // 'UQ…' or null
s.lang, s.scheme  // from tin.bar, or the browser outside it
s.context         // tin.bar context: app, platform, `from.collection` when opened from a collection
s.initData        // signed string for your server (inside tin.bar, signed in), or null
await s.getInitData();                               // a fresh one

await s.connect();                                   // tin.bar sign-in window / TON Connect modal
const { boc } = await s.sendTransaction({            // same format as TON Connect
    messages: [{ address: 'UQ…', amount: '10000000', payload: '<base64 BOC>' }],
});
await s.openLink('https://example.org');             // tin.bar asks "Leave to …?" first
await s.close();                                     // closes the mini app (tin.bar only)
s.onChange(render);                                  // wallet or theme changed
```

Errors are `WalletError` with a `code`: `user_rejected`, `not_signed_in`, `wallet_mismatch` (another wallet is
connected than the one signed in on tin.bar), `busy` (another transfer is waiting), `bad_params`, `wrong_network`,
`rate_limited`, `timeout`, `internal`.

### Rules of tin.bar

- **Network**: tin.bar works on mainnet. A `VITE_NETWORK=testnet` build refuses transfers inside tin.bar
  (`wrong_network`); use testnet only for the standalone mode.
- **Transfers**: 1–4 messages, amounts in nanotons as integer strings, `validUntil` at most 5 minutes ahead
  (by default 5 minutes). The adapter checks the same limits in both modes. tin.bar shows the user the app name,
  domain, amounts and recipients before the wallet opens.
- **The wallet address is for display only.** Do not trust `s.wallet` on your server: anyone can call your API with
  any address. Send `initData` instead and verify it (see [Your server](#your-server-who-is-the-user)).
- **Frame**: the site must allow tin.bar to frame it — `Content-Security-Policy: frame-ancestors https://tin.bar`
  and no `X-Frame-Options: DENY/SAMEORIGIN`. GitHub Pages sends neither header, so it works as is. A
  `<meta>` CSP cannot set `frame-ancestors`: it must be an HTTP header.
- **Sandbox**: no popups, no modal dialogs (`alert`, `confirm`), no navigation of the whole tin.bar page. Use
  `s.openLink()` for external links.
- **tin.js** must be loaded as a classic `<script>` from `https://tin.bar/tin/v1.js` — it trusts only the host it was
  loaded from. Do not bundle or self-host it.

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

Outside tin.bar (`mode: 'standalone'`) there is no `initData`: the server has to check the wallet
itself (TON Connect `ton_proof`).

Your app id: tin.bar → **My apps** → **API keys**.

## Secret key (server → tin.bar API)

tin.bar → **My apps** → **API keys** → **Create a key**: `tin_sk_…`, shown once. Keep it on the
server only (an environment variable), never in page code: a request with the key from a browser is
refused (`403 key_in_browser`) — revoke such a key. A new key keeps the old ones working for a day.

```bash
curl -H "Authorization: Bearer $TINBAR_KEY" https://api.tin.bar/v1/app   # which app this key is
```

The open API (`/v1`) will grow: NFT of a wallet, collections, items — for servers with the key and
for pages without it.

## Deploy to GitHub Pages

One time: repository **Settings → Pages → Source: Deploy from a branch → `gh-pages`, `/ (root)`**.
Set `url` and `iconUrl` in `public/tonconnect-manifest.json` to the Pages address.

```bash
npm run deploy   # builds and pushes dist/ to the gh-pages branch
```

The page is at `https://<owner>.github.io/<repo>/` a minute or two later.

## License

MIT
