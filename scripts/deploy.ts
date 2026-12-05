// Deploys WorldCore (no constructor args, no owner), the BountyBoard third-party example,
// and registers our three games. Registering is open to anyone and gives the deployer no power.
// Writes the addresses for the apps.
import fs from "fs";
import path from "path";
import hre from "hardhat";

async function main() {
  const net = hre.network.name;
  const { contract, deploymentTransaction } = await hre.viem.sendDeploymentTransaction("WorldCore");
  const pc = await hre.viem.getPublicClient();
  const receipt = await pc.waitForTransactionReceipt({ hash: deploymentTransaction.hash });
  const board = await hre.viem.deployContract("BountyBoard", [contract.address]);

  const appUrl = process.env.APP_URL ?? "http://localhost:5173";
  for (const [name, page] of [["Mine It", "mine"], ["Forge It", "forge"], ["The Great Forge", "battle"]]) {
    const hash = await contract.write.registerGame([name, `${appUrl}/${page}.html`]);
    await pc.waitForTransactionReceipt({ hash });
  }

  const info = {
    network: net,
    chainId: pc.chain.id,
    address: contract.address,
    bountyBoard: board.address,
    deployBlock: Number(receipt.blockNumber),
    tx: deploymentTransaction.hash,
  };
  fs.mkdirSync(path.join(__dirname, "../deployments"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, `../deployments/${net}.json`), JSON.stringify(info, null, 2));

  const chain = net === "monadTestnet" ? "monad" : "local";
  const env = [
    `VITE_CHAIN=${chain}`,
    `VITE_WORLD_ADDRESS=${contract.address}`,
    `VITE_DEPLOY_BLOCK=${info.deployBlock}`,
    `VITE_BOARD_ADDRESS=${board.address}`,
    `VITE_FUNDER_URL=${process.env.VITE_FUNDER_URL ?? "http://localhost:8787"}`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(__dirname, "../app/.env.local"), env);
  console.log("WorldCore deployed:", info);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
