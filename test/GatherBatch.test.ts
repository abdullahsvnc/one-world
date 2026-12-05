import { expect } from "chai";
import hre from "hardhat";
import { loadFixture, mine, time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";

const IRON = 1n, WOOD = 2n, PICKAXE = 4n;

async function deploy() {
  const world = await hre.viem.deployContract("WorldCore");
  const wallets = await hre.viem.getWalletClients();
  const players = await Promise.all(
    wallets.slice(0, 8).map((w) => hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: w } })),
  );
  return { world, wallets, players, pc: await hre.viem.getPublicClient() };
}

/** Sends the given txs into ONE block, so time-based regen cannot blur the comparison. */
async function oneBlock(send: () => Promise<unknown>) {
  await hre.network.provider.send("evm_setAutomine", [false]);
  try {
    await send();
    await mine(1);
  } finally {
    await hre.network.provider.send("evm_setAutomine", [true]);
  }
}

describe("WorldCore.gatherBatch", () => {
  it("a batch equals the same number of single gathers (items, energy, reserve)", async () => {
    const { world, wallets, players } = await loadFixture(deploy);
    const [a, b] = players;
    await oneBlock(async () => {
      await a.write.gatherBatch([0n, 5n]);
      for (let i = 0; i < 5; i++) await b.write.gather([1n]);
    });
    const [A, B] = [wallets[0].account.address, wallets[1].account.address];
    expect(await world.read.balanceOf([A, IRON])).to.equal(15n);
    expect(await world.read.balanceOf([B, IRON])).to.equal(15n);
    expect(await world.read.energyOf([A])).to.equal(await world.read.energyOf([B]));
    // every player has their own regions: A mined only A's region 0, B only B's region 1
    const [ra, rb] = [await world.read.regionReserves([A]), await world.read.regionReserves([B])];
    expect(ra[0]).to.equal(285n);
    expect(ra[1]).to.equal(300n);
    expect(rb[0]).to.equal(300n);
    expect(rb[1]).to.equal(285n);
  });

  it("emits one Gathered event with the total", async () => {
    const { world, wallets, players, pc } = await loadFixture(deploy);
    const hash = await players[0].write.gatherBatch([4n, 7n]);
    const rc = await pc.waitForTransactionReceipt({ hash });
    const ev = await world.getEvents.Gathered({}, { blockHash: rc.blockHash } as any);
    expect(ev.length).to.equal(1);
    expect(ev[0].args.amount).to.equal(21n);
    expect(ev[0].args.item).to.equal(WOOD);
    expect(await world.read.balanceOf([wallets[0].account.address, WOOD])).to.equal(21n);
  });

  it("a pickaxe that breaks mid-batch: yield drops to base after the break", async () => {
    const { world, wallets, players, pc } = await loadFixture(deploy);
    const p = players[0];
    const me = wallets[0].account.address;
    await p.write.gather([0n]); // 3 iron
    await p.write.gather([4n]); // 3 wood
    await p.write.craft([PICKAXE, 1n]); // 3 iron + 2 wood
    await p.write.gatherBatch([0n, 18n]); // 18 uses, 108 iron
    expect(await world.read.pickaxeWear([me])).to.equal(18n);
    await time.increase(100); // energy back to 20
    const before = await world.read.balanceOf([me, IRON]);
    const hash = await p.write.gatherBatch([0n, 4n]); // 6 + 6 (breaks) + 3 + 3
    const rc = await pc.waitForTransactionReceipt({ hash });
    expect((await world.read.balanceOf([me, IRON])) - before).to.equal(18n);
    expect(await world.read.balanceOf([me, PICKAXE])).to.equal(0n);
    expect(await world.read.pickaxeWear([me])).to.equal(0n);
    const broken = await world.getEvents.ToolBroken({}, { blockHash: rc.blockHash } as any);
    expect(broken.length).to.equal(1);
  });

  it("stops when the region runs dry and charges energy only for gathers done", async () => {
    const { world, wallets, players } = await loadFixture(deploy);
    const p = players[0], me = wallets[0].account.address;
    // Drain your own region 0: a round spends 20 energy (-60 iron) while the 100 s wait regrows +50.
    let got = 60n;
    while (got === 60n) {
      await time.increase(100);
      const before = await world.read.balanceOf([me, IRON]);
      await p.write.gatherBatch([0n, 20n]);
      got = (await world.read.balanceOf([me, IRON])) - before;
    }
    // The last batch found less than 60: it stopped early and charged only the gathers it ran.
    expect(got < 60n).to.equal(true);
    expect(await world.read.energyOf([me])).to.equal(20n - (got + 2n) / 3n);
    expect((await world.read.regionReserves([me]))[0]).to.equal(0n);
    // Empty at the start of the call: revert (next block 1 s later = no regen tick yet).
    await time.setNextBlockTimestamp((await time.latest()) + 1);
    await expect(p.write.gatherBatch([0n, 1n])).to.be.rejectedWith("RegionDepleted");
    // Another player's region 0 is untouched.
    expect((await world.read.regionReserves([wallets[1].account.address]))[0]).to.equal(300n);
  });

  it("needs energy for the whole batch; zero times and bad regions revert", async () => {
    const { players } = await loadFixture(deploy);
    await expect(players[0].write.gatherBatch([0n, 21n])).to.be.rejectedWith("NotEnoughEnergy");
    await expect(players[0].write.gatherBatch([0n, 0n])).to.be.rejectedWith("BadAmount");
    await expect(players[0].write.gatherBatch([8n, 1n])).to.be.rejectedWith("BadRegion");
    await players[0].write.gatherBatch([0n, 15n]);
    await expect(players[0].write.gatherBatch([0n, 10n])).to.be.rejectedWith("NotEnoughEnergy");
  });
});
