// Verifies the deployed contracts on Monadscan through the devnads Agents API (https://devnads.com/agents).
// MonadVision (Sourcify) is covered by `npx hardhat verify`. Run after `npx hardhat compile`.
//   npx tsx scripts/verify-monadscan.ts            (reads deployments/monadTestnet.json)
import fs from "fs";
import path from "path";

const root = path.join(__dirname, "..");
const dep = JSON.parse(fs.readFileSync(path.join(root, "deployments/monadTestnet.json"), "utf8"));

function buildInfo(src: string, name: string) {
  // Use the build-info that produced THIS artifact (there can be several in artifacts/build-info).
  const dbg = JSON.parse(fs.readFileSync(path.join(root, `artifacts/${src}/${name}.dbg.json`), "utf8"));
  return JSON.parse(fs.readFileSync(path.join(root, `artifacts/${src}`, dbg.buildInfo), "utf8"));
}

async function verify(src: string, name: string, address: string, constructorArgs?: string) {
  const bi = buildInfo(src, name);
  const res = await fetch("https://agents.devnads.com/v1/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chainId: dep.chainId,
      contractAddress: address,
      contractName: `${src}:${name}`,
      compilerVersion: `v${bi.solcLongVersion}`,
      standardJsonInput: bi.input,
      constructorArgs,
      evmVersion: bi.input.settings.evmVersion,
      optimizationUsed: bi.input.settings.optimizer.enabled,
      runs: bi.input.settings.optimizer.runs,
    }),
  });
  console.log(name, res.status, (await res.text()).slice(0, 400));
}

async function main() {
  await verify("contracts/WorldCore.sol", "WorldCore", dep.address);
  // BountyBoard(address world): one ABI-encoded address = 12 zero bytes + 20 address bytes.
  await verify("contracts/examples/BountyBoard.sol", "BountyBoard", dep.bountyBoard, "0".repeat(24) + dep.address.slice(2).toLowerCase());
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
