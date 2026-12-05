// One World SDK: thin wrapper over the public WorldCore ABI.
// It holds no secret and no privilege: any app could rewrite it from the ABI alone.
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  nonceManager,
  type Address,
  type Chain,
  type Hex,
  type Log,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat, monadTestnet } from "viem/chains";
import { worldAbi } from "./abi";
import { RULES } from "./rules";

export { worldAbi, RULES };

export const Item = { GOLD: 0, IRON: 1, WOOD: 2, SWORD: 3, PICKAXE: 4 } as const;
export const ITEM_NAMES = ["Gold", "Iron", "Wood", "Sword", "Pickaxe"] as const;
export const IRON_REGIONS = [0, 1, 2, 3];
export const WOOD_REGIONS = [4, 5, 6, 7];

export type Inventory = { gold: number; iron: number; wood: number; sword: number; pickaxe: number };

export type WorldConfig = {
  chain: "monad" | "local";
  address: Address;
  rpcUrl?: string;
  privateKey?: Hex; // omit for a read-only client (dashboard)
};

export function chainFor(name: WorldConfig["chain"]): Chain {
  return name === "monad" ? monadTestnet : hardhat;
}

/**
 * Public Monad testnet RPCs, tried in order; viem moves to the next one on errors such as 429.
 * Ankr first: 300 req / 10 s per IP vs ~20 req/s on the others (docs.monad.xyz/developer-essentials/testnets).
 * Measured 2026-12-05: the other two returned 429 to our IP after a deploy + one page session.
 */
export const MONAD_TESTNET_RPCS = [
  "https://rpc.ankr.com/monad_testnet",
  "https://testnet-rpc.monad.xyz",
  "https://rpc-testnet.monadinfra.com",
];

export function transportFor(cfg: Pick<WorldConfig, "chain" | "rpcUrl">) {
  if (cfg.rpcUrl) return http(cfg.rpcUrl);
  if (cfg.chain === "monad") return fallback(MONAD_TESTNET_RPCS.map((u) => http(u, { retryCount: 1 })));
  return http();
}

/** Turns a revert into a short reason such as "NotEnoughEnergy". */
export function revertReason(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.shortMessage;
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

export function createWorld(cfg: WorldConfig) {
  const chain = chainFor(cfg.chain);
  const transport = transportFor(cfg);
  // multicall batching: reads made in the same tick (e.g. the HUD) go out as ONE eth_call via Multicall3
  const pub = createPublicClient({ chain, transport, pollingInterval: 500, batch: { multicall: true } });
  const account = cfg.privateKey ? privateKeyToAccount(cfg.privateKey, { nonceManager }) : undefined;
  const wallet = account ? createWalletClient({ chain, transport, account }) : undefined;
  const base = { address: cfg.address, abi: worldAbi } as const;

  const player = account?.address;

  /** Sends a tx and returns at once; `done` resolves when it is mined (or rejects with a revert). */
  async function send(functionName: any, args: readonly unknown[]) {
    if (!wallet || !account) throw new Error("read-only world client");
    // One estimate does two jobs: a rule violation reverts here (decoded reason, no gas spent),
    // and the result becomes the exact gas limit. Monad bills the LIMIT, so we add no buffer.
    // Measured on testnet: estimate == used for every action (scripts/measure-gas-testnet.ts).
    const gas = await pub.estimateContractGas({ ...base, functionName, args, account } as any);
    const hash = await wallet.writeContract({ ...base, functionName, args, gas, account, chain } as any);
    const done = pub.waitForTransactionReceipt({ hash }).then((r) => {
      if (r.status !== "success") throw new Error("transaction reverted");
      return r;
    });
    return { hash, done };
  }

  const read = {
    async inventory(who: Address = player!): Promise<Inventory> {
      const b = await pub.readContract({ ...base, functionName: "inventory", args: [who] });
      return { gold: Number(b[0]), iron: Number(b[1]), wood: Number(b[2]), sword: Number(b[3]), pickaxe: Number(b[4]) };
    },
    async energy(who: Address = player!) {
      return Number(await pub.readContract({ ...base, functionName: "energyOf", args: [who] }));
    },
    async pickaxeWear(who: Address = player!) {
      return Number(await pub.readContract({ ...base, functionName: "pickaxeWear", args: [who] }));
    },
    /** The player's OWN regions: every player has a private world; only items are shared. */
    async regions(who: Address = player!) {
      const r = await pub.readContract({ ...base, functionName: "regionReserves", args: [who] });
      return r.map(Number);
    },
    /** The player's OWN boss. */
    async boss(who: Address = player!) {
      const [epoch, hp, maxHp] = await Promise.all([
        pub.readContract({ ...base, functionName: "bossEpoch", args: [who] }),
        pub.readContract({ ...base, functionName: "bossHp", args: [who] }),
        pub.readContract({ ...base, functionName: "bossMaxHp", args: [who] }),
      ]);
      return { epoch: Number(epoch), hp: Number(hp), maxHp: Number(maxHp) };
    },
    async goldLeftToday() {
      const [starter, reward] = await pub.readContract({ ...base, functionName: "goldLeftToday" });
      return { starter: Number(starter), reward: Number(reward) };
    },
    async games() {
      const n = Number(await pub.readContract({ ...base, functionName: "gameCount" }));
      const ids = Array.from({ length: Math.min(n, 50) }, (_, i) => n - 1 - i); // newest 50
      return Promise.all(
        ids.map(async (id) => ({ id, ...(await pub.readContract({ ...base, functionName: "getGame", args: [BigInt(id)] })) })),
      );
    },
    async openOffers(item?: number) {
      const n = Number(await pub.readContract({ ...base, functionName: "nextOfferId" }));
      const from = Math.max(0, n - 100);
      const [ids, list] = await pub.readContract({
        ...base,
        functionName: "getOffers",
        args: [BigInt(from), 100n],
      });
      return list
        .map((o, i) => ({
          id: Number(ids[i]),
          seller: o.seller,
          item: Number(o.item),
          amount: Number(o.amount),
          price: Number(o.pricePerUnit),
        }))
        .filter((o) => o.amount > 0 && (item === undefined || o.item === item))
        .sort((a, b) => a.price - b.price);
    },
    async nativeBalance(who: Address = player!) {
      return pub.getBalance({ address: who });
    },
  };

  return {
    address: cfg.address,
    chain,
    player,
    publicClient: pub,
    read,
    /** `times` > 1 sends one gatherBatch tx: ~same gas as a single gather, so batch your clicks. */
    gather: (region: number, times = 1) =>
      times > 1 ? send("gatherBatch", [BigInt(region), BigInt(times)]) : send("gather", [BigInt(region)]),
    craft: (item: number, times = 1) => send("craft", [BigInt(item), BigInt(times)]),
    createOffer: (item: number, amount: number, pricePerUnit: number) =>
      send("createOffer", [BigInt(item), BigInt(amount), BigInt(pricePerUnit)]),
    buy: (offerId: number, amount: number) => send("buy", [BigInt(offerId), BigInt(amount)]),
    cancelOffer: (offerId: number) => send("cancelOffer", [BigInt(offerId)]),
    attackBoss: (swords: number) => send("attackBoss", [BigInt(swords)]),
    registerGame: (name: string, url: string) => send("registerGame", [name, url]),
    /** Push items to a wallet or a game contract (ERC-1155). `data` carries the intent for contracts. */
    transfer: (to: Address, item: number, amount: number, data: Hex = "0x") =>
      send("safeTransferFrom", [player!, to, BigInt(item), BigInt(amount), data]),

    /**
     * Polls WorldCore events from `fromBlock` onward, in small block ranges (public RPCs cap getLogs ranges).
     * Returns a stop function.
     */
    watchEvents(onLogs: (logs: Log[] & any[]) => void, fromBlock?: bigint, step = 100n) {
      let stopped = false;
      let next = fromBlock;
      (async () => {
        while (!stopped) {
          try {
            const latest = await pub.getBlockNumber();
            let cur: bigint = next ?? latest;
            while (!stopped && cur <= latest) {
              const to: bigint = cur + step - 1n < latest ? cur + step - 1n : latest;
              const logs = await pub.getContractEvents({ ...base, fromBlock: cur, toBlock: to });
              if (logs.length) onLogs(logs as any);
              cur = to + 1n;
            }
            next = cur;
          } catch (e) {
            console.warn("event poll failed, retrying", e);
          }
          await new Promise((r) => setTimeout(r, 1000));
        }
      })();
      return () => {
        stopped = true;
      };
    },
  };
}

export type World = ReturnType<typeof createWorld>;
