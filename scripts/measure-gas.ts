// Measures gas used per WorldCore action on the in-process Hardhat chain.
// Monad prices cold storage differently, so treat these as a lower bound and re-measure on testnet.
import hre from "hardhat";

async function main() {
  const world = await hre.viem.deployContract("WorldCore");
  const [a, b] = await hre.viem.getWalletClients();
  const pub = await hre.viem.getPublicClient();
  const A = await hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: a } });
  const B = await hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: b } });
  const g = async (label: string, p: Promise<`0x${string}`>) => {
    const r = await pub.waitForTransactionReceipt({ hash: await p });
    console.log(label.padEnd(28), r.gasUsed.toString());
  };
  await g("gather (first, joins)", A.write.gather([0n]));
  await g("gather (repeat)", A.write.gather([0n]));
  for (let i = 0; i < 3; i++) await A.write.gather([1n]);
  await g("gather wood", A.write.gather([4n]));
  await g("craft sword", A.write.craft([3n, 1n]));
  await A.write.gather([5n]); // more wood
  await g("craft pickaxe", A.write.craft([4n, 1n]));
  await g("gather with pickaxe", A.write.gather([2n]));
  await g("createOffer", A.write.createOffer([1n, 1n, 1n]));
  await g("buy (first, joins)", B.write.buy([0n, 1n]));
  await g("attackBoss 1", A.write.attackBoss([1n]));
  await g("registerGame", B.write.registerGame(["Some Game", "https://example.org/game"]));
}
main().catch((e) => { console.error(e); process.exit(1); });
