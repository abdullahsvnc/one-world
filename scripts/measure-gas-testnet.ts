// Measures estimate vs. used gas for each action on Monad testnet (Monad bills the gas LIMIT).
//   npx tsx scripts/measure-gas-testnet.ts      (uses DEPLOYER_PRIVATE_KEY from .env, spends ~0.07 MON)
import "dotenv/config";
import fs from "fs";
import { createPublicClient, createWalletClient, fallback, formatEther, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { monadTestnet } from "viem/chains";
import { worldAbi } from "../sdk/abi";

const dep = JSON.parse(fs.readFileSync("deployments/monadTestnet.json", "utf8"));
const address = dep.address as Address;
const transport = fallback([http("https://rpc.ankr.com/monad_testnet"), http("https://testnet-rpc.monad.xyz")]);
const pub = createPublicClient({ chain: monadTestnet, transport });
const account = privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY as Hex);
const wallet = createWalletClient({ chain: monadTestnet, transport, account });

async function step(label: string, functionName: any, args: readonly unknown[]) {
  const est = await pub.estimateContractGas({ address, abi: worldAbi, functionName, args, account } as any);
  const hash = await wallet.writeContract({ address, abi: worldAbi, functionName, args, gas: est } as any);
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(label.padEnd(24), "estimate", String(est).padStart(7), "used", String(r.gasUsed).padStart(7), r.status);
}

async function main() {
  const before = await pub.getBalance({ address: account.address });
  await step("gather (first, joins)", "gather", [0n]);
  await step("gather (repeat)", "gather", [0n]);
  await step("gatherBatch iron x5", "gatherBatch", [1n, 5n]);
  await step("gatherBatch wood x10", "gatherBatch", [4n, 10n]);
  await step("craft sword", "craft", [3n, 1n]);
  await step("attackBoss 1", "attackBoss", [1n]);
  const after = await pub.getBalance({ address: account.address });
  console.log("spent", formatEther(before - after), "MON for 6 txs");
}
main().catch((e) => { console.error(e.shortMessage ?? e); process.exit(1); });
