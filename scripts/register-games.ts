// Registers our three games once they have a public URL. Anyone could do the same for their own game.
//   APP_URL=https://your-host npx hardhat run scripts/register-games.ts --network monadTestnet
import fs from "fs";
import hre from "hardhat";

async function main() {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("Set APP_URL to the public URL of the games.");
  const dep = JSON.parse(fs.readFileSync(`deployments/${hre.network.name}.json`, "utf8"));
  const world = await hre.viem.getContractAt("WorldCore", dep.address);
  const pc = await hre.viem.getPublicClient();
  // Registry entries are permanent: skip URLs that are already registered (safe to re-run).
  const n = Number(await world.read.gameCount());
  const have = new Set<string>();
  for (let i = 0; i < n; i++) have.add((await world.read.getGame([BigInt(i)])).url);
  for (const [name, page] of [["Mine It", "mine"], ["Forge It", "forge"], ["The Great Forge", "battle"]]) {
    if (have.has(`${appUrl}/${page}.html`)) {
      console.log("already registered", name);
      continue;
    }
    const hash = await world.write.registerGame([name, `${appUrl}/${page}.html`]);
    await pc.waitForTransactionReceipt({ hash });
    console.log("registered", name);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
