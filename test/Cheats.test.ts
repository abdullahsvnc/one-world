// "A game can lie, it cannot make the world lie."
// Each test is one thing a dishonest game client or bot might try. All of them fail on-chain.
import { expect } from "chai";
import hre from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { encodeFunctionData, parseAbi, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const GOLD = 0n, IRON = 1n;

async function deploy() {
  const world = await hre.viem.deployContract("WorldCore");
  const [cheater, victim] = await hre.viem.getWalletClients();
  const asCheater = await hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: cheater } });
  const asVictim = await hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: victim } });
  return { world, cheater, victim, asCheater, asVictim };
}

describe("Cheats: a dishonest client cannot break the world", () => {
  it("cannot print items: a raw mint() call hits no function", async () => {
    const { world, cheater } = await loadFixture(deploy);
    const data = encodeFunctionData({
      abi: parseAbi(["function mint(address to, uint256 id, uint256 amount)"]),
      args: [cheater.account.address, GOLD, 1_000_000n],
    });
    await expect(cheater.sendTransaction({ to: world.address, data })).to.be.rejected;
    expect(await world.read.balanceOf([cheater.account.address, GOLD])).to.equal(0n);
  });

  it("cannot claim a bigger harvest: the chain decides the yield (+3), not the game", async () => {
    const { world, asCheater, cheater } = await loadFixture(deploy);
    // a cheating UI may show "+30", but the only door is gather(), and gather() pays BASE_YIELD
    await asCheater.write.gather([0n]);
    expect(await world.read.balanceOf([cheater.account.address, IRON])).to.equal(3n);
  });

  it("cannot spam gather past the energy cap", async () => {
    const { asCheater } = await loadFixture(deploy);
    let err: any;
    for (let i = 0; i < 50 && !err; i++) await asCheater.write.gather([0n]).catch((e) => (err = e));
    expect(String(err?.message)).to.include("NotEnoughEnergy");
  });

  it("cannot take another player's items", async () => {
    const { asCheater, asVictim, cheater, victim } = await loadFixture(deploy);
    await asVictim.write.gather([0n]);
    await expect(
      asCheater.write.safeTransferFrom([victim.account.address, cheater.account.address, IRON, 3n, "0x"]),
    ).to.be.rejectedWith("ERC1155MissingApprovalForAll");
  });

  it("cannot sell what it does not own, or buy without gold", async () => {
    const { asCheater, asVictim } = await loadFixture(deploy);
    await expect(asCheater.write.createOffer([IRON, 100n, 1n])).to.be.rejectedWith("InsufficientBalance");
    await asVictim.write.gather([0n]);
    await asVictim.write.createOffer([IRON, 3n, 1000n]);
    await expect(asCheater.write.buy([0n, 1n])).to.be.rejectedWith("InsufficientBalance");
  });

  it("a sybil farm of new wallets cannot print gold past the daily starter budget", async () => {
    const { world } = await loadFixture(deploy);
    const test = await hre.viem.getTestClient();
    const pub = await hre.viem.getPublicClient();
    const cap = await world.read.STARTER_DAILY_CAP();
    const each = await world.read.STARTER_GOLD();
    const wallets = Number(cap / each) + 2; // 2 more than the budget allows
    let total = 0n;
    for (let i = 0; i < wallets; i++) {
      const acct = privateKeyToAccount(generatePrivateKey());
      await test.setBalance({ address: acct.address, value: parseEther("1") });
      const w = await hre.viem.getWalletClient(acct.address);
      const hash = await w.writeContract({ address: world.address, abi: world.abi, functionName: "gather", args: [4n], account: acct });
      await pub.waitForTransactionReceipt({ hash });
      total += await world.read.balanceOf([acct.address, GOLD]);
    }
    expect(total).to.equal(cap); // never more than the cap, no matter how many wallets
    const [starterLeft] = await world.read.goldLeftToday();
    expect(starterLeft).to.equal(0n);
  });
});
