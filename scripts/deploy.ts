// Deploys WorldCore (no constructor args, no owner), the BountyBoard third-party example,
// and registers our three games. Registering is open to anyone and gives the deployer no power.
// Writes the addresses for the apps.
//
// Monad note: eth_getTransactionByHash returns null while a tx is pending, so we never call it.
// We send the raw deployment and wait for the receipt instead.
// To reuse an already deployed world (e.g. after a failed run): WORLD_ADDRESS=0x... WORLD_BLOCK=123
import fs from "fs";
import path from "path";
import hre from "hardhat";
import type { Address, Hex } from "viem";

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

async function main() {
  const net = hre.network.name;
  const pc = await hre.viem.getPublicClient();

  const world = process.env.WORLD_ADDRESS
    ? { address: process.env.WORLD_ADDRESS as Address, block: BigInt(process.env.WORLD_BLOCK ?? 0), hash: undefined }
    : await deployRaw("WorldCore");
  const board = await deployRaw("BountyBoard", [world.address]);
  const contract = await hre.viem.getContractAt("WorldCore", world.address);

  // Registry entries are permanent. On a public chain, register only once the games have a public URL.
  const appUrl = process.env.APP_URL ?? (net === "monadTestnet" ? undefined : "http://localhost:5173");
  if (appUrl) {
    for (const [name, page] of [["Mine It", "mine"], ["Forge It", "forge"], ["The Great Forge", "battle"]]) {
      const hash = await contract.write.registerGame([name, `${appUrl}/${page}.html`]);
      await pc.waitForTransactionReceipt({ hash });
    }
  } else {
    console.log("APP_URL not set: games not registered yet. Run scripts/register-games.ts later.");
  }

  const info = {
    network: net,
    chainId: pc.chain.id,
    address: world.address,
    bountyBoard: board.address,
    deployBlock: Number(world.block),
    tx: world.hash,
  };
  fs.mkdirSync(path.join(__dirname, "../deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, `../deployments/${net}.json`), JSON.stringify(info, null, 2));

  const chain = net === "monadTestnet" ? "monad" : "local";
  const env = [
    `VITE_CHAIN=${chain}`,
    `VITE_WORLD_ADDRESS=${world.address}`,
    `VITE_DEPLOY_BLOCK=${info.deployBlock}`,
    `VITE_BOARD_ADDRESS=${board.address}`,
    `VITE_FUNDER_URL=${process.env.VITE_FUNDER_URL ?? "http://localhost:8787"}`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(__dirname, "../app/.env.local"), env);
  console.log("Deployed:", info);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
