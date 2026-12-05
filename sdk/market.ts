// MON market SDK: thin wrapper over the public MonMarket ABI. No secret, no privilege.
// Selling = pushing items to the market with the price in `data` (no approval ever).
import {
  createWalletClient,
  encodeAbiParameters,
  nonceManager,
  parseEther,
  type Address,
  type Log,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { marketAbi } from "./marketAbi";
import { chainFor, transportFor, type World, type WorldConfig } from "./world";

export { marketAbi };

/** Items that can be sold for MON: iron, wood, sword, pickaxe. Gold cannot. */
export const MARKET_ITEMS = [1, 2, 3, 4] as const;
/** gameId that means "no game brought this sale": no fee is taken. */
export const NO_GAME = 2n ** 256n - 1n;

export type MarketListing = { id: number; seller: Address; item: number; remaining: number; price: bigint };
export type DevEarning = { gameId: number; developer: Address; name: string; sales: number; earned: bigint };

/** "0.0015" -> wei. Throws on empty, zero, negative, non-numbers and more than 18 decimals. */
export function parsePrice(mon: string): bigint {
  const s = mon.trim();
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) throw new Error("Enter a price above 0");
  const dec = s.split(".")[1] ?? "";
  if (dec.length > 18) throw new Error("Enter a price above 0");
  const wei = parseEther(s);
  if (wei <= 0n) throw new Error("Enter a price above 0");
  return wei;
}

export function createMarket(cfg: WorldConfig, marketAddress: Address, world: World) {
  const pub = world.publicClient;
  const chain = chainFor(cfg.chain);
  const account = cfg.privateKey ? privateKeyToAccount(cfg.privateKey, { nonceManager }) : undefined;
  const wallet = account ? createWalletClient({ chain, transport: transportFor(cfg), account }) : undefined;
  const base = { address: marketAddress, abi: marketAbi } as const;
  const player = account?.address;

  /** Same shape as the world SDK's writes: returns at once, `done` resolves when mined. */
  async function send(functionName: any, args: readonly unknown[], value?: bigint) {
    if (!wallet || !account) throw new Error("read-only market client");
    const gas = await pub.estimateContractGas({ ...base, functionName, args, account, value } as any);
    const hash = await wallet.writeContract({ ...base, functionName, args, gas, account, chain, value } as any);
    const done = pub.waitForTransactionReceipt({ hash }).then((r) => {
      if (r.status !== "success") throw new Error("transaction reverted");
      return r;
    });
    return { hash, done };
  }

  async function allListings(): Promise<MarketListing[]> {
    const n = Number(await pub.readContract({ ...base, functionName: "nextListingId" }));
    const from = Math.max(0, n - 200);
    const [ids, list] = await pub.readContract({ ...base, functionName: "getListings", args: [BigInt(from), 200n] });
    return list
      .map((l, i) => ({
        id: Number(ids[i]),
        seller: l.seller,
        item: Number(l.item),
        remaining: Number(l.remaining),
        price: l.pricePerUnit,
      }))
      .filter((l) => l.remaining > 0);
  }

  async function logsInRanges(eventName: "Bought" | "Withdrawn", fromBlock: bigint, step = 100n) {
    const latest = await pub.getBlockNumber();
    const out: any[] = [];
    for (let cur = fromBlock; cur <= latest; cur += step) {
      const to = cur + step - 1n < latest ? cur + step - 1n : latest;
      out.push(...(await pub.getContractEvents({ ...base, eventName, fromBlock: cur, toBlock: to })));
    }
    return out;
  }

  const read = {
    /** Open listings, cheapest first. */
    async listings(item?: number) {
      return (await allListings())
        .filter((l) => item === undefined || l.item === item)
        .sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : a.id - b.id));
    },
    async myListings(who: Address = player!) {
      return (await allListings()).filter((l) => l.seller.toLowerCase() === who.toLowerCase());
    },
    async owed(who: Address = player!) {
      return pub.readContract({ ...base, functionName: "owed", args: [who] });
    },
    /** Fees earned per registered game, summed from Bought events (withdrawals do not lower it). */
    async devEarnings(fromBlock: bigint): Promise<DevEarning[]> {
      const [games, bought] = await Promise.all([world.read.games(), logsInRanges("Bought", fromBlock)]);
      const rows = new Map<number, DevEarning>(
        games.map((g) => [g.id, { gameId: g.id, developer: g.developer, name: g.name, sales: 0, earned: 0n }]),
      );
      for (const l of bought) {
        const row = rows.get(Number(l.args.gameId));
        if (!row) continue;
        row.sales += 1;
        row.earned += l.args.fee as bigint;
      }
      return [...rows.values()].sort((a, b) => (a.earned < b.earned ? 1 : a.earned > b.earned ? -1 : a.gameId - b.gameId));
    },
  };

  return {
    address: marketAddress,
    player,
    read,
    /** Push `amount` of `item` to the market at `priceMon` MON each. */
    list: (item: number, amount: number, priceMon: string) =>
      world.transfer(marketAddress, item, amount, encodeAbiParameters([{ type: "uint256" }], [parsePrice(priceMon)])),
    buy: (id: number, amount: number, price: bigint, gameId: number | bigint) =>
      send("buy", [BigInt(id), BigInt(amount), BigInt(gameId)], BigInt(amount) * price),
    cancel: (id: number) => send("cancel", [BigInt(id)]),
    withdraw: () => send("withdraw", []),

    /** Polls MonMarket events in small block ranges. Returns a stop function. */
    watch(onLogs: (logs: Log[] & any[]) => void, fromBlock?: bigint, step = 100n) {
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
            console.warn("market poll failed, retrying", e);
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

export type Market = ReturnType<typeof createMarket>;
