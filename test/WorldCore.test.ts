import { expect } from "chai";
import hre from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { getAddress } from "viem";

const GOLD = 0n, IRON = 1n, WOOD = 2n, SWORD = 3n, PICKAXE = 4n;
const IRON_REGION = 0n, WOOD_REGION = 4n;

async function deploy() {
  const world = await hre.viem.deployContract("WorldCore");
  const [miner, smith, warrior, other] = await hre.viem.getWalletClients();
  const as = (w: typeof miner) =>
    hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: w } });
  return {
    world,
    miner, smith, warrior, other,
    asMiner: await as(miner),
    asSmith: await as(smith),
    asWarrior: await as(warrior),
    asOther: await as(other),
  };
}

async function gatherN(c: any, region: bigint, n: number) {
  for (let i = 0; i < n; i++) await c.write.gather([region]);
}

describe("WorldCore", () => {
  it("has no owner, admin or mint function", async () => {
    const { world } = await loadFixture(deploy);
    const names = world.abi.filter((x: any) => x.type === "function").map((x: any) => x.name.toLowerCase());
    for (const bad of ["owner", "mint", "setrule", "upgrade", "withdraw", "transferownership"]) {
      expect(names.some((n: string) => n.includes(bad)), bad).to.equal(false);
    }
  });

  it("first action auto-joins with starter gold and full energy", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    await asMiner.write.gather([IRON_REGION]);
    const inv = await world.read.inventory([miner.account.address]);
    expect(inv[Number(GOLD)]).to.equal(40n);
    expect(inv[Number(IRON)]).to.equal(3n);
    expect(await world.read.energyOf([miner.account.address])).to.equal(19n);
    expect(await world.read.joined([miner.account.address])).to.equal(true);
  });

  it("regions 0-3 give iron, 4-7 give wood, 8+ reverts", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    await asMiner.write.gather([WOOD_REGION]);
    expect(await world.read.balanceOf([miner.account.address, WOOD])).to.equal(3n);
    await expect(asMiner.write.gather([8n])).to.be.rejectedWith("BadRegion");
  });

  it("energy runs out, then regenerates over time", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    let ok = 0;
    let err: any;
    for (let i = 0; i < 200; i++) {
      try { await asMiner.write.gather([IRON_REGION]); ok++; } catch (e) { err = e; break; }
    }
    expect(String(err?.message)).to.include("NotEnoughEnergy");
    expect(ok).to.be.greaterThanOrEqual(20); // cap 20 plus regen from block time
    await time.increase(20);
    expect(Number(await world.read.energyOf([miner.account.address]))).to.be.greaterThanOrEqual(4);
  });

  it("crafting burns inputs; missing inputs revert", async () => {
    const { world, asSmith, smith } = await loadFixture(deploy);
    await expect(asSmith.write.craft([SWORD, 1n])).to.be.rejectedWith("InsufficientBalance");
    await gatherN(asSmith, IRON_REGION, 4); // 12 iron
    await gatherN(asSmith, WOOD_REGION, 1); // 3 wood
    await asSmith.write.craft([SWORD, 1n]); // 10 iron + 2 wood
    const inv = await world.read.inventory([smith.account.address]);
    expect(inv[Number(SWORD)]).to.equal(1n);
    expect(inv[Number(IRON)]).to.equal(2n);
    expect(inv[Number(WOOD)]).to.equal(1n);
    await expect(asSmith.write.craft([GOLD, 1n])).to.be.rejectedWith("BadItem");
  });

  it("pickaxe doubles iron yield and breaks after its durability", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 1); // 3 iron
    await gatherN(asMiner, WOOD_REGION, 1); // 3 wood
    await asMiner.write.craft([PICKAXE, 1n]); // 3 iron + 2 wood
    const me = miner.account.address;
    await asMiner.write.gather([IRON_REGION]);
    expect(await world.read.balanceOf([me, IRON])).to.equal(6n);

    for (let i = 1; i < 20; i++) {
      await time.increase(5); // keep energy up
      await asMiner.write.gather([IRON_REGION]);
    }
    expect(await world.read.balanceOf([me, PICKAXE])).to.equal(0n);
    expect(await world.read.pickaxeWear([me])).to.equal(0n);
    await asMiner.write.gather([IRON_REGION]);
    expect(await world.read.balanceOf([me, IRON])).to.equal(20n * 6n + 3n);
  });

  it("market: escrow, partial atomic buy, cancel returns rest", async () => {
    const { world, asMiner, asSmith, miner, smith } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 4); // 12 iron
    await asMiner.write.createOffer([IRON, 10n, 2n]);
    expect(await world.read.balanceOf([miner.account.address, IRON])).to.equal(2n);

    await asSmith.write.buy([0n, 4n]); // smith joins (50 gold) and pays 8
    expect(await world.read.balanceOf([smith.account.address, IRON])).to.equal(4n);
    expect(await world.read.balanceOf([smith.account.address, GOLD])).to.equal(32n);
    expect(await world.read.balanceOf([miner.account.address, GOLD])).to.equal(48n);

    await expect(asSmith.write.buy([0n, 7n])).to.be.rejectedWith("BadAmount");
    await expect(asSmith.write.cancelOffer([0n])).to.be.rejectedWith("NotSeller");
    await asMiner.write.cancelOffer([0n]);
    expect(await world.read.balanceOf([miner.account.address, IRON])).to.equal(8n);
    await expect(asSmith.write.buy([0n, 1n])).to.be.rejectedWith("OfferEmpty");
  });

  it("buyer without enough gold cannot take items", async () => {
    const { world, asMiner, asSmith, smith } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 2);
    await asMiner.write.createOffer([IRON, 6n, 100n]);
    await expect(asSmith.write.buy([0n, 1n])).to.be.rejectedWith("InsufficientBalance");
    expect(await world.read.balanceOf([smith.account.address, IRON])).to.equal(0n);
  });

  it("gold cannot be listed on the market", async () => {
    const { asMiner } = await loadFixture(deploy);
    await asMiner.write.gather([IRON_REGION]);
    await expect(asMiner.write.createOffer([GOLD, 10n, 1n])).to.be.rejectedWith("BadItem");
  });

  it("boss: swords are consumed, damage and capped reward recorded", async () => {
    const { world, asWarrior, warrior } = await loadFixture(deploy);
    await gatherN(asWarrior, IRON_REGION, 7); // 21 iron
    await gatherN(asWarrior, WOOD_REGION, 2); // 6 wood
    await asWarrior.write.craft([SWORD, 2n]); // 20 iron, 4 wood
    const [starterBefore, rewardBefore] = await world.read.goldLeftToday();
    await asWarrior.write.attackBoss([2n]);
    expect(await world.read.bossHp([warrior.account.address])).to.equal(5450n);
    expect(await world.read.balanceOf([warrior.account.address, SWORD])).to.equal(0n);
    expect(await world.read.balanceOf([warrior.account.address, GOLD])).to.equal(72n); // 40 + 2*16
    expect(await world.read.damageDealt([1n, warrior.account.address])).to.equal(50n);
    const [starterAfter, rewardAfter] = await world.read.goldLeftToday();
    expect(rewardAfter).to.equal(rewardBefore - 32n);
    expect(starterAfter).to.equal(starterBefore); // boss rewards never touch the starter budget
    await expect(asWarrior.write.attackBoss([1n])).to.be.rejectedWith("InsufficientBalance");
  });

  it("defeating YOUR boss starts a harder epoch and refills every one of YOUR regions", async () => {
    const { world, asMiner, asWarrior, warrior, miner } = await loadFixture(deploy);
    // 220 swords = 5500 damage. Needs 2200 iron + 440 wood. A pickaxe (6 iron/use) halves the clicks.
    const me = warrior.account.address;
    const burst = async (region: bigint, n: number) => {
      await time.increase(100); // refill energy (20) and reserves
      for (let i = 0; i < n; i++) await asWarrior.write.gather([region]);
    };
    let r = 0;
    while ((await world.read.balanceOf([me, WOOD])) < 460n) await burst(4n + BigInt(r++ % 4), 20);
    while ((await world.read.balanceOf([me, IRON])) < 2200n) {
      if ((await world.read.balanceOf([me, PICKAXE])) === 0n) {
        if ((await world.read.balanceOf([me, IRON])) >= 3n) await asWarrior.write.craft([PICKAXE, 1n]);
      }
      await burst(BigInt(r++ % 4), 20);
    }
    await asWarrior.write.craft([SWORD, 220n]);

    await time.increase(100);
    await asWarrior.write.gatherBatch([1n, 20n]); // drain the warrior's region 1 a bit
    await gatherN(asMiner, 1n, 1); // and the miner's own region 1
    expect((await world.read.regionReserves([me]))[1] < 300n).to.equal(true);

    await asWarrior.write.attackBoss([220n]);
    expect(await world.read.bossEpoch([me])).to.equal(2n);
    expect(await world.read.bossMaxHp([me])).to.equal(8250n);
    expect(await world.read.bossHp([me])).to.equal(8250n);
    const after = await world.read.regionReserves([me]);
    for (const v of after) expect(v).to.equal(300n);
    // Other players' worlds are untouched: the miner's boss and drained region stay as they were.
    const m = miner.account.address;
    expect(await world.read.bossEpoch([m])).to.equal(1n);
    expect(await world.read.bossHp([m])).to.equal(5500n);
    expect((await world.read.regionReserves([m]))[1] < 300n).to.equal(true);
    const events = await world.getEvents.BossDefeated();
    expect(getAddress(events[0].args.finisher!)).to.equal(getAddress(warrior.account.address));
  });

  it("region reserve regenerates but never exceeds max", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 5);
    await time.increase(10_000);
    expect((await world.read.regionReserves([miner.account.address]))[0]).to.equal(300n);
  });

  it("getOffers pages through offers", async () => {
    const { world, asMiner } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 3);
    await asMiner.write.createOffer([IRON, 3n, 1n]);
    await asMiner.write.createOffer([IRON, 3n, 2n]);
    const [ids, list] = await world.read.getOffers([0n, 10n]);
    expect(ids.length).to.equal(2);
    expect(list[1].pricePerUnit).to.equal(2n);
    const [ids2] = await world.read.getOffers([5n, 10n]);
    expect(ids2.length).to.equal(0);
  });

  // ---------------------------------------------------------------- v2

  it("items are ERC-1155: gold and items move between wallets", async () => {
    const { world, asMiner, miner, smith } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 2); // 6 iron, 50 gold
    const me = miner.account.address, you = smith.account.address;
    await asMiner.write.safeTransferFrom([me, you, IRON, 4n, "0x"]);
    await asMiner.write.safeTransferFrom([me, you, GOLD, 10n, "0x"]);
    expect(await world.read.balanceOf([you, IRON])).to.equal(4n);
    expect(await world.read.balanceOf([you, GOLD])).to.equal(10n);
    expect(await world.read.balanceOf([me, GOLD])).to.equal(30n);
    const ev = await world.getEvents.TransferSingle();
    expect(ev.length).to.be.greaterThan(0);
  });

  it("nobody can move another player's items without approval", async () => {
    const { asSmith, asMiner, miner, smith } = await loadFixture(deploy);
    await asMiner.write.gather([IRON_REGION]);
    await expect(
      asSmith.write.safeTransferFrom([miner.account.address, smith.account.address, IRON, 1n, "0x"]),
    ).to.be.rejectedWith("ERC1155MissingApprovalForAll");
  });

  it("direct deposits into WorldCore are refused (no stuck items)", async () => {
    const { world, asMiner, miner } = await loadFixture(deploy);
    await asMiner.write.gather([IRON_REGION]);
    await expect(
      asMiner.write.safeTransferFrom([miner.account.address, world.address, IRON, 1n, "0x"]),
    ).to.be.rejectedWith("ERC1155InvalidReceiver");
  });

  it("escrow balance of the contract equals open offer amounts", async () => {
    const { world, asMiner, asSmith } = await loadFixture(deploy);
    await gatherN(asMiner, IRON_REGION, 4); // 12 iron
    await asMiner.write.createOffer([IRON, 5n, 1n]);
    await asMiner.write.createOffer([IRON, 4n, 2n]);
    await asSmith.write.buy([0n, 2n]);
    await asMiner.write.cancelOffer([1n]);
    const [, list] = await world.read.getOffers([0n, 10n]);
    const open = list.filter((o: any) => o.item === IRON).reduce((a: bigint, o: any) => a + o.amount, 0n);
    expect(await world.read.balanceOf([world.address, IRON])).to.equal(open);
    expect(open).to.equal(3n);
  });

  it("starter gold comes from its own daily budget", async () => {
    const { world, asMiner, asSmith } = await loadFixture(deploy);
    const [s0, r0] = await world.read.goldLeftToday();
    await asMiner.write.gather([IRON_REGION]);
    await asSmith.write.gather([IRON_REGION]);
    const [s1, r1] = await world.read.goldLeftToday();
    expect(s1).to.equal(s0 - 80n);
    expect(r1).to.equal(r0);
  });

  it("game registry: anyone registers, it grants no power, bad info reverts", async () => {
    const { world, asOther, other } = await loadFixture(deploy);
    await asOther.write.registerGame(["Lumber Bot", "https://example.org"]);
    expect(await world.read.gameCount()).to.equal(1n);
    const g = await world.read.getGame([0n]);
    expect(g.name).to.equal("Lumber Bot");
    expect(getAddress(g.developer)).to.equal(getAddress(other.account.address));
    await expect(asOther.write.registerGame(["", ""])).to.be.rejectedWith("BadGameInfo");
    await expect(asOther.write.registerGame(["x".repeat(49), ""])).to.be.rejectedWith("BadGameInfo");
    // registering does not make anyone a player or give items
    expect(await world.read.joined([other.account.address])).to.equal(false);
    expect(await world.read.balanceOf([other.account.address, GOLD])).to.equal(0n);
  });

  it("metadata is on-chain and interfaces are discoverable", async () => {
    const { world } = await loadFixture(deploy);
    const u = await world.read.uri([IRON]);
    expect(u.startsWith("data:application/json;utf8,")).to.equal(true);
    expect(JSON.parse(u.slice("data:application/json;utf8,".length)).name).to.equal("Iron");
    await expect(world.read.uri([99n])).to.be.rejectedWith("BadItem");
    expect(await world.read.supportsInterface(["0xd9b67a26"])).to.equal(true); // ERC-1155
    expect(await world.read.VERSION()).to.equal("2.1.0");
  });
});

describe("sdk/rules.ts mirrors the contract", () => {
  it("every RULES value equals the on-chain constant", async () => {
    const { RULES } = await import("../sdk/rules");
    const world: any = await hre.viem.deployContract("WorldCore");
    for (const [k, v] of Object.entries(RULES)) {
      expect(Number(await world.read[k]()), k).to.equal(v);
    }
  });
});
