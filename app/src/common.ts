// Shared app plumbing: config, burner wallet, gas drip, HUD, toasts.
// Games use only the public SDK; nothing here has protocol privileges.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { createWorld, revertReason, RULES, type World } from "../../sdk/world";
import { createMarket, type Market } from "../../sdk/market";

export const CONFIG = {
  chain: (import.meta.env.VITE_CHAIN ?? "local") as "monad" | "local",
  address: import.meta.env.VITE_WORLD_ADDRESS as Address,
  deployBlock: BigInt(import.meta.env.VITE_DEPLOY_BLOCK ?? 0),
  funderUrl: import.meta.env.VITE_FUNDER_URL as string | undefined,
  rpcUrl: import.meta.env.VITE_RPC_URL as string | undefined,
  market: import.meta.env.VITE_MARKET_ADDRESS as Address | undefined,
  marketBlock: BigInt(import.meta.env.VITE_MARKET_BLOCK || import.meta.env.VITE_DEPLOY_BLOCK || 0),
  marketGameId: Number(import.meta.env.VITE_MARKET_GAME_ID || NaN),
  mineGameId: Number(import.meta.env.VITE_MINE_GAME_ID || NaN),
};

/**
 * Burner wallet: a testnet-only key kept in this browser's localStorage, so a player can
 * scan a QR code and play without installing a wallet. Never use it for anything of value.
 */
export function burnerKey(): Hex {
  const k = "oneworld.burner";
  let pk = localStorage.getItem(k) as Hex | null;
  if (!pk) {
    pk = generatePrivateKey();
    localStorage.setItem(k, pk);
  }
  return pk;
}

export function playerWorld(): World {
  if (!CONFIG.address) throw new Error("VITE_WORLD_ADDRESS is not set. Run the deploy script first.");
  return createWorld({ chain: CONFIG.chain, address: CONFIG.address, rpcUrl: CONFIG.rpcUrl, privateKey: burnerKey() });
}

/** MON market client for this player's burner wallet. Throws if the market is not deployed. */
export function playerMarket(world: World): Market {
  if (!CONFIG.market) throw new Error("VITE_MARKET_ADDRESS is not set. Run the deploy script first.");
  const cfg = { chain: CONFIG.chain, address: CONFIG.address, rpcUrl: CONFIG.rpcUrl, privateKey: burnerKey() };
  return createMarket(cfg, CONFIG.market, world);
}

export function readOnlyWorld(): World {
  return createWorld({ chain: CONFIG.chain, address: CONFIG.address, rpcUrl: CONFIG.rpcUrl });
}

/** Asks the funder for a little gas if the burner is empty. */
export async function ensureGas(world: World) {
  const bal = await world.read.nativeBalance();
  // ask for gas when fewer than ~5 actions are left (one action is ~0.01 MON on Monad testnet)
  if (bal >= 50_000_000_000_000_000n || !CONFIG.funderUrl) return;
  toast("Getting testnet gas…");
  const r = await fetch(`${CONFIG.funderUrl}/drip`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: world.player }),
  });
  if (!r.ok) toast(`Gas drip failed: ${await r.text()}`, true);
}

export function short(a?: string) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
}

export function toast(msg: string, bad = false) {
  let box = document.getElementById("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.className = `toast${bad ? " bad" : ""}`;
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

const FRIENDLY: Record<string, string> = {
  NotEnoughEnergy: "Not enough energy. Wait a moment.",
  InsufficientBalance: "You do not have enough of that.",
  RegionDepleted: "This region is empty. Try another one.",
  OfferEmpty: "That offer is sold out.",
  ListingEmpty: "Someone bought it first.",
  WrongPayment: "Price changed. Refresh and try again.",
  NotSeller: "Only the seller can cancel this.",
  NothingOwed: "Nothing to withdraw.",
};

/** Runs a world action, shows a friendly error, refreshes the HUD. Returns true on success. */
export async function act(
  label: string,
  fn: () => Promise<{ hash: string; done: Promise<unknown> }>,
  refresh?: () => void,
): Promise<boolean> {
  try {
    const { done } = await fn();
    await done;
    return true;
  } catch (e) {
    const r = revertReason(e);
    toast(`${label}: ${FRIENDLY[r] ?? r}`, true);
    return false;
  } finally {
    refresh?.();
  }
}

/** Renders the shared HUD: address, energy and inventory. Returns a refresh function. */
export function mountHud(world: World, el: HTMLElement) {
  async function refresh() {
    try {
      const [inv, energy, wear] = await Promise.all([world.read.inventory(), world.read.energy(), world.read.pickaxeWear()]);
      el.innerHTML = `
        <span class="addr" title="${world.player}">${short(world.player)}</span>
        <span>⚡ ${energy}/${RULES.ENERGY_CAP}</span>
        <span>🪙 ${inv.gold}</span>
        <span>⛓ ${inv.iron}</span>
        <span>🪵 ${inv.wood}</span>
        <span>🗡 ${inv.sword}</span>
        <span>⛏ ${inv.pickaxe}${inv.pickaxe ? ` (${RULES.PICKAXE_DURABILITY - wear} uses)` : ""}</span>`;
    } catch (e) {
      el.textContent = `RPC error: ${revertReason(e)}`;
    }
  }
  refresh();
  setInterval(refresh, 2000);
  return refresh;
}
