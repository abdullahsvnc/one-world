// Deploys WorldCore (no constructor args, no owner), the BountyBoard third-party example,
// the MonMarket (sell items for MON), and registers our games. Registering is open to anyone
// and gives the deployer no power. Writes the addresses for the apps.
//
// Monad note: eth_getTransactionByHash returns null while a tx is pending, so we never call it.
// We send the raw deployment and wait for the receipt instead.
// To reuse an already deployed world (e.g. after a failed run): WORLD_ADDRESS=0x... WORLD_BLOCK=123
// To add ONLY the market to the world in deployments/<net>.json: MARKET_ONLY=1
import fs from "fs";
import path from "path";
import hre from "hardhat";
import { parseEventLogs, type Address, type Hex } from "viem";

async function deployRaw(name: string, args: readonly unknown[] = []) {
  const art = await hre.artifacts.readArtifact(name);
  const [wallet] = await hre.viem.getWalletClients();
  const pc = await hre.viem.getPublicClient();
  const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode as Hex, args });
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
  console.log(`${name}: ${r.contractAddress} (block ${r.blockNumber}, gas ${r.gasUsed})`);
  return { address: r.contractAddress as Address, block: r.blockNumber, hash };
}

/** Registers a game and returns its REAL id from the GameRegistered event (never assume the order). */
export async function registerAndGetId(worldAddress: Address, name: string, url: string): Promise<number> {
  const world = await hre.viem.getContractAt("WorldCore", worldAddress);
  const pc = await hre.viem.getPublicClient();
  const hash = await world.write.registerGame([name, url]);
  const r = await pc.waitForTransactionReceipt({ hash });
  const [ev] = parseEventLogs({ abi: world.abi, logs: r.logs, eventName: "GameRegistered" });
  console.log(`registered ${name} as game ${ev.args.id}`);
  return Number(ev.args.id);
}

/** Id of the first registered game with this name, or undefined. */
export async function findGameId(worldAddress: Address, name: string): Promise<number | undefined> {
  const world = await hre.viem.getContractAt("WorldCore", worldAddress);
  const n = Number(await world.read.gameCount());
  for (let i = 0; i < n; i++) if ((await world.read.getGame([BigInt(i)])).name === name) return i;
  return undefined;
}

async function main() {
  const net = hre.network.name;
  const pc = await hre.viem.getPublicClient();
  const depFile = path.join(__dirname, `../deployments/${net}.json`);
  const marketOnly = process.env.MARKET_ONLY === "1";
  const prev = marketOnly ? JSON.parse(fs.readFileSync(depFile, "utf8")) : undefined;

  const world = prev
    ? { address: prev.address as Address, block: BigInt(prev.deployBlock), hash: prev.tx }
    : process.env.WORLD_ADDRESS
      ? { address: process.env.WORLD_ADDRESS as Address, block: BigInt(process.env.WORLD_BLOCK ?? 0), hash: undefined }
      : await deployRaw("WorldCore");
  const boardAddress: Address = prev ? prev.bountyBoard : (await deployRaw("BountyBoard", [world.address])).address;
  const market = await deployRaw("MonMarket", [world.address]);

  // Registry entries are permanent. On a public chain, register only once the games have a public URL.
  const appUrl = process.env.APP_URL ?? (net === "monadTestnet" ? undefined : "http://localhost:5173");
  let mineGameId: number | undefined;
  let marketGameId: number | undefined;
  if (appUrl) {
    if (!marketOnly) {
      mineGameId = await registerAndGetId(world.address, "Mine It", `${appUrl}/mine.html`);
      await registerAndGetId(world.address, "Forge It", `${appUrl}/forge.html`);
      await registerAndGetId(world.address, "Forge Defense", `${appUrl}/td.html`);
    }
    marketGameId = await registerAndGetId(world.address, "World Market", `${appUrl}/market.html`);
  } else {
    console.log("APP_URL not set: games not registered yet. Run scripts/register-games.ts later.");
  }
  mineGameId ??= await findGameId(world.address, "Mine It");

  const info = {
    network: net,
    chainId: pc.chain.id,
    address: world.address,
    bountyBoard: boardAddress,
    monMarket: market.address,
    marketGameId,
    mineGameId,
    deployBlock: Number(world.block),
    marketBlock: Number(market.block),
    tx: world.hash,
  };
  fs.mkdirSync(path.dirname(depFile), { recursive: true });
  fs.writeFileSync(depFile, JSON.stringify(info, null, 2));
  writeAppEnv(net, info);
  console.log("Deployed:", info);
}

export function writeAppEnv(net: string, info: Record<string, any>) {
  const chain = net === "monadTestnet" ? "monad" : "local";
  const env = [
    `VITE_CHAIN=${chain}`,
    `VITE_WORLD_ADDRESS=${info.address}`,
    `VITE_DEPLOY_BLOCK=${info.deployBlock}`,
    `VITE_BOARD_ADDRESS=${info.bountyBoard}`,
    `VITE_MARKET_ADDRESS=${info.monMarket ?? ""}`,
    `VITE_MARKET_BLOCK=${info.marketBlock ?? info.deployBlock}`,
    `VITE_MARKET_GAME_ID=${info.marketGameId ?? ""}`,
    `VITE_MINE_GAME_ID=${info.mineGameId ?? ""}`,
    `VITE_FUNDER_URL=${process.env.VITE_FUNDER_URL ?? "http://localhost:8787"}`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(__dirname, "../app/.env.local"), env);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
