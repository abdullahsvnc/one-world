// "Fourth app": an independent bot/game that WE did not plan for.
// It imports only the public ABI (no SDK, no API key, no backend, no permission)
// and still plays in the same economy: cuts wood, sells it on the shared market.
//
//   npx tsx scripts/lumberjack.ts --local            (Hardhat node)
//   LUMBER_PRIVATE_KEY=0x... npx tsx scripts/lumberjack.ts   (Monad testnet)
import "dotenv/config";
import fs from "fs";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { hardhat, monadTestnet } from "viem/chains";
import { worldAbi } from "../sdk/abi";

const local = process.argv.includes("--local");
const chain = local ? hardhat : monadTestnet;
const dep = JSON.parse(fs.readFileSync(`deployments/${local ? "localhost" : "monadTestnet"}.json`, "utf8"));
const address = dep.address as Address;
// Local: Hardhat public test account #8. Testnet: your own testnet-only key.
const pk = (local
  ? "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97"
  : process.env.LUMBER_PRIVATE_KEY ?? generatePrivateKey()) as Hex;

const account = privateKeyToAccount(pk);
const transport = http(local ? "http://127.0.0.1:8545" : process.env.MONAD_RPC_URL);
const pub = createPublicClient({ chain, transport });
const wallet = createWalletClient({ chain, transport, account });

async function call(functionName: any, args: readonly unknown[]) {
  const { request } = await pub.simulateContract({ address, abi: worldAbi, functionName, args, account } as any);
  const hash = await wallet.writeContract(request as any);
  await pub.waitForTransactionReceipt({ hash });
}

async function main() {
  console.log("Lumberjack bot", account.address, "→ WorldCore", address);
  // Register in the open game list (discovery only; nobody approves it). Skip if already listed.
  const n = Number(await pub.readContract({ address, abi: worldAbi, functionName: "gameCount" }));
  let listed = false;
  for (let i = 0; i < n && !listed; i++) {
    const g = await pub.readContract({ address, abi: worldAbi, functionName: "getGame", args: [BigInt(i)] });
    listed = g.developer.toLowerCase() === account.address.toLowerCase();
  }
  if (!listed) {
    await call("registerGame", ["Lumberjack Bot", "scripts/lumberjack.ts (ABI-only bot)"]);
    console.log("registered as game #" + n);
  }
  for (let i = 0; i < 5; i++) {
    await call("gather", [5n]); // region 5 = wood
    process.stdout.write("🪵");
  }
  const wood = await pub.readContract({ address, abi: worldAbi, functionName: "balanceOf", args: [account.address, 2n] });
  console.log(`\nwood: ${wood}`);
  await call("createOffer", [2n, wood, 1n]);
  console.log(`listed ${wood} wood at 1 gold on the shared market. Smiths in Forge It can buy it now.`);
}

main().catch((e) => {
  console.error(e.shortMessage ?? e);
  process.exit(1);
});
