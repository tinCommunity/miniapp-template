// Build-time settings from .env.local (see .env.example and README).
const env = import.meta.env;

/** `https://tin.bar/app/<slug>` — where "Open in tin.bar" leads; empty — the tin.bar app catalog. */
export const TINBAR_APP_URL: string = env.VITE_TINBAR_APP_URL ?? '';

/** tin.bar for NFT data (`/api/v1`); another one only for a test stand. */
export const TINBAR_ORIGIN: string = env.VITE_TINBAR_ORIGIN || 'https://tin.bar';

/** tin.bar works on mainnet. */
export const EXPLORER = 'https://tonviewer.com';
