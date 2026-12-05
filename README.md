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
  any address. A signed `initData` (like Telegram's) is planned in tin.js; until then, a server must verify the user
  itself (e.g. TON Connect `ton_proof`), or rely only on what the blockchain shows.
- **Frame**: the site must allow tin.bar to frame it — `Content-Security-Policy: frame-ancestors https://tin.bar`
  and no `X-Frame-Options: DENY/SAMEORIGIN`. GitHub Pages sends neither header, so it works as is. A
  `<meta>` CSP cannot set `frame-ancestors`: it must be an HTTP header.
- **Sandbox**: no popups, no modal dialogs (`alert`, `confirm`), no navigation of the whole tin.bar page. Use
  `s.openLink()` for external links.
- **tin.js** must be loaded as a classic `<script>` from `https://tin.bar/tin/v1.js` — it trusts only the host it was
  loaded from. Do not bundle or self-host it.

## Deploy to GitHub Pages

One time: repository **Settings → Pages → Source: Deploy from a branch → `gh-pages`, `/ (root)`**.
Set `url` and `iconUrl` in `public/tonconnect-manifest.json` to the Pages address.

```bash
npm run deploy   # builds and pushes dist/ to the gh-pages branch
```

The page is at `https://<owner>.github.io/<repo>/` a minute or two later.

## License

MIT
