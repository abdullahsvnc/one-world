// Registers our games once they have a public URL. Anyone could do the same for their own game.
//   APP_URL=https://your-host npx hardhat run scripts/register-games.ts --network monadTestnet
import fs from "fs";
import hre from "hardhat";
import { registerAndGetId, writeAppEnv } from "./deploy";

async function main() {
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("Set APP_URL to the public URL of the games.");
  const file = `deployments/${hre.network.name}.json`;
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  const world = await hre.viem.getContractAt("WorldCore", dep.address);
  // Registry entries are permanent: skip URLs that are already registered (safe to re-run).
  const n = Number(await world.read.gameCount());
  const have = new Map<string, number>();
  for (let i = 0; i < n; i++) have.set((await world.read.getGame([BigInt(i)])).url, i);
  const pages = [["Mine It", "mine"], ["Forge It", "forge"], ["Forge Defense", "td"]];
  if (dep.monMarket) pages.push(["World Market", "market"]);
  for (const [name, page] of pages) {
    const url = `${appUrl}/${page}.html`;
    let id = have.get(url);
    if (id !== undefined) console.log("already registered", name, "as", id);
    else id = await registerAndGetId(dep.address, name, url);
    if (page === "mine") dep.mineGameId = id;
    if (page === "market") dep.marketGameId = id;
  }
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  writeAppEnv(hre.network.name, dep);
}
main().catch((e) => { console.error(e); process.exit(1); });
