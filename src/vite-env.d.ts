/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** `mainnet` (default, the network of tin.bar) or `testnet` (only for testing outside tin.bar). */
    readonly VITE_NETWORK?: string;
    /** Link to this app on tin.bar (`https://tin.bar/app/<slug>`), shown when the page is opened on its own. */
    readonly VITE_TINBAR_APP_URL?: string;
    /** tin.bar for NFT data (default `https://tin.bar`). */
    readonly VITE_TINBAR_ORIGIN?: string;
}
