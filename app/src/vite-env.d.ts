/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CHAIN?: string;
  readonly VITE_WORLD_ADDRESS?: string;
  readonly VITE_DEPLOY_BLOCK?: string;
  readonly VITE_FUNDER_URL?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_MARKET_ADDRESS?: string;
  readonly VITE_MARKET_BLOCK?: string;
  readonly VITE_MARKET_GAME_ID?: string;
  readonly VITE_MINE_GAME_ID?: string;
}
