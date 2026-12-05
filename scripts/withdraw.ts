// Withdraws the MON fees the deploy wallet earned as a game developer on MonMarket.
//   npm run withdraw -- --network localhost   (or --network monadTestnet)
import fs from "fs";
import hre from "hardhat";
import { formatEther } from "viem";

async function main() {
  const dep = JSON.parse(fs.readFileSync(`deployments/${hre.network.name}.json`, "utf8"));
  if (!dep.monMarket) throw new Error("No monMarket in deployments file. Deploy it first.");
  const [wallet] = await hre.viem.getWalletClients();
  const pc = await hre.viem.getPublicClient();
  const market = await hre.viem.getContractAt("MonMarket", dep.monMarket);
  const me = wallet.account.address;
  const owed = await market.read.owed([me]);
  console.log("developer:", me);
  console.log("balance:  ", formatEther(await pc.getBalance({ address: me })), "MON");
  console.log("owed:     ", formatEther(owed), "MON");
  if (owed === 0n) return console.log("Nothing to withdraw");
  const hash = await market.write.withdraw();
  await pc.waitForTransactionReceipt({ hash });
  console.log("withdrawn:", formatEther(owed), "MON");
  console.log("balance:  ", formatEther(await pc.getBalance({ address: me })), "MON");
}
main().catch((e) => { console.error(e); process.exit(1); });
