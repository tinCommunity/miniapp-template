// Build-time settings from .env.local (see .env.example and README).
const env = import.meta.env;

/** tin.bar works on mainnet; testnet is only for testing the page outside tin.bar. */
export const NETWORK: 'mainnet' | 'testnet' = env.VITE_NETWORK === 'testnet' ? 'testnet' : 'mainnet';

/** `https://tin.bar/app/<slug>` once the app is added on tin.bar; empty — no "Open in tin.bar" link. */
export const TINBAR_APP_URL: string = env.VITE_TINBAR_APP_URL ?? '';

/** TON Connect manifest for the standalone mode; served next to index.html. */
export const MANIFEST_URL = new URL('tonconnect-manifest.json', window.location.href).toString();

export const EXPLORER = NETWORK === 'mainnet' ? 'https://tonviewer.com' : 'https://testnet.tonviewer.com';

/** tin.bar for NFT data (`/api/v1`); another one only for a test stand. */
export const TINBAR_ORIGIN: string = env.VITE_TINBAR_ORIGIN || 'https://tin.bar';
