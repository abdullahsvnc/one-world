import { expect } from "chai";
import hre from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { encodeAbiParameters, parseAbiParameters, parseEther } from "viem";

const GOLD = 0n, IRON = 1n, WOOD = 2n;
const P = parseEther("0.001");
const list = (price: bigint) => encodeAbiParameters(parseAbiParameters("uint256"), [price]);

async function deploy() {
  const world = await hre.viem.deployContract("WorldCore");
  const market = await hre.viem.deployContract("MonMarket", [world.address]);
  const [seller, buyer, stranger, dev] = await hre.viem.getWalletClients();
  const as = (w: typeof seller) => hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: w } });
  const asMarket = (w: typeof seller) => hre.viem.getContractAt("MonMarket", market.address, { client: { wallet: w } });
  const ws = await as(seller);
  await ws.write.gather([0n]);
  await ws.write.gather([0n]); // seller: 6 iron, 40 gold
  const S = seller.account.address;
  return {
    world, market, seller, buyer, stranger, dev, S, ws, as, asMarket,
    ms: await asMarket(seller), mb: await asMarket(buyer), mx: await asMarket(stranger),
  };
}

describe("MonMarket: listing", () => {
  it("lists by push and escrows items", async () => {
    const { world, market, S, ws } = await loadFixture(deploy);
    await ws.write.safeTransferFrom([S, market.address, IRON, 5n, list(P)]);
    expect(await world.read.balanceOf([market.address, IRON])).to.equal(5n);
    const l = await market.read.listings([0n]);
    expect(l[0].toLowerCase()).to.equal(S.toLowerCase());
    expect(l.slice(1)).to.deep.equal([IRON, 5n, P]);
    expect(await market.read.nextListingId()).to.equal(1n);
    const ev = await market.getEvents.Listed();
    expect(ev[0].args).to.include({ id: 0n, item: IRON, amount: 5n, pricePerUnit: P });
  });

  it("rejects gold, zero price and bad data", async () => {
    const { market, S, ws } = await loadFixture(deploy);
    await expect(ws.write.safeTransferFrom([S, market.address, GOLD, 5n, list(P)])).to.be.rejectedWith("BadItem");
    await expect(ws.write.safeTransferFrom([S, market.address, IRON, 5n, list(0n)])).to.be.rejectedWith("BadAmount");
    await expect(ws.write.safeTransferFrom([S, market.address, IRON, 5n, "0x"])).to.be.rejectedWith("BadIntent");
  });

  it("rejects direct calls not from the world", async () => {
    const { mx, stranger } = await loadFixture(deploy);
    const me = stranger.account.address;
    await expect(mx.write.onERC1155Received([me, me, IRON, 5n, list(P)])).to.be.rejectedWith("NotWorld");
  });

  it("refuses batch pushes", async () => {
    const { market, S, ws } = await loadFixture(deploy);
    await expect(
      ws.write.safeBatchTransferFrom([S, market.address, [IRON], [1n], list(P)]),
    ).to.be.rejectedWith("BatchNotSupported");
  });

  it("cancel returns remaining items, only seller", async () => {
    const { world, market, S, ws, ms, mx } = await loadFixture(deploy);
    await ws.write.safeTransferFrom([S, market.address, IRON, 5n, list(P)]);
    await expect(mx.write.cancel([0n])).to.be.rejectedWith("NotSeller");
    await ms.write.cancel([0n]);
    expect(await world.read.balanceOf([S, IRON])).to.equal(6n);
    expect((await market.read.listings([0n]))[2]).to.equal(0n);
    await expect(ms.write.cancel([0n])).to.be.rejectedWith("ListingEmpty");
  });

  it("getListings pages like getOffers", async () => {
    const { market, S, ws } = await loadFixture(deploy);
    await ws.write.safeTransferFrom([S, market.address, IRON, 2n, list(P)]);
    await ws.write.safeTransferFrom([S, market.address, IRON, 3n, list(2n * P)]);
    expect((await market.read.getListings([0n, 10n]))[0]).to.deep.equal([0n, 1n]);
    expect((await market.read.getListings([1n, 10n]))[0]).to.deep.equal([1n]);
  });
});

async function deployWithSale() {
  const f = await deploy();
  const wd = await f.as(f.dev);
  await wd.write.registerGame(["Dev Game", "x"]); // game id 0, developer = dev
  await f.ws.write.safeTransferFrom([f.S, f.market.address, IRON, 5n, list(P)]);
  const pub = await hre.viem.getPublicClient();
  return { ...f, pub, D: f.dev.account.address, B: f.buyer.account.address, md: await f.asMarket(f.dev) };
}

const fee = (cost: bigint) => (cost * 250n) / 10000n;

describe("MonMarket: buying with MON", () => {
  it("buy moves item and splits MON 97.5/2.5", async () => {
    const { world, market, mb, pub, S, D, B } = await loadFixture(deployWithSale);
    const before = await pub.getBalance({ address: S });
    const cost = 4n * P;
    await mb.write.buy([0n, 4n, 0n], { value: cost });
    expect(await world.read.balanceOf([B, IRON])).to.equal(4n);
    expect(await pub.getBalance({ address: S })).to.equal(before + cost - fee(cost));
    expect(await market.read.owed([D])).to.equal(fee(cost));
    expect((await market.read.listings([0n]))[2]).to.equal(1n);
    const ev = await market.getEvents.Bought();
    expect(ev[0].args).to.include({ id: 0n, amount: 4n, cost, gameId: 0n, fee: fee(cost) });
  });

  it("no fee without a valid game id", async () => {
    const { market, mb, pub, S, D } = await loadFixture(deployWithSale);
    const NO_GAME = await market.read.NO_GAME();
    const before = await pub.getBalance({ address: S });
    await mb.write.buy([0n, 1n, NO_GAME], { value: P });
    await mb.write.buy([0n, 1n, 99n], { value: P });
    expect(await pub.getBalance({ address: S })).to.equal(before + 2n * P);
    expect(await market.read.owed([D])).to.equal(0n);
  });

  it("wrong payment reverts", async () => {
    const { mb } = await loadFixture(deployWithSale);
    await expect(mb.write.buy([0n, 2n, 0n], { value: 2n * P - 1n })).to.be.rejectedWith("WrongPayment");
    await expect(mb.write.buy([0n, 2n, 0n], { value: 2n * P + 1n })).to.be.rejectedWith("WrongPayment");
  });

  it("cannot over-buy, buy zero, or buy a cancelled listing", async () => {
    const { mb, ms } = await loadFixture(deployWithSale);
    await expect(mb.write.buy([0n, 6n, 0n], { value: 6n * P })).to.be.rejectedWith("BadAmount");
    await expect(mb.write.buy([0n, 0n, 0n], { value: 0n })).to.be.rejectedWith("BadAmount");
    await ms.write.cancel([0n]);
    await expect(mb.write.buy([0n, 1n, 0n], { value: P })).to.be.rejectedWith("ListingEmpty");
  });

  it("tiny sale rounds fee down to zero", async () => {
    const { market, ws, mb, pub, S, D } = await loadFixture(deployWithSale);
    await ws.write.safeTransferFrom([S, market.address, IRON, 1n, list(1n)]); // listing 1, 1 wei each
    const before = await pub.getBalance({ address: S });
    await mb.write.buy([1n, 1n, 0n], { value: 1n });
    expect(await pub.getBalance({ address: S })).to.equal(before + 1n);
    expect(await market.read.owed([D])).to.equal(0n);
  });

  it("seller can buy own listing", async () => {
    const { world, market, ms, S, D } = await loadFixture(deployWithSale);
    await ms.write.buy([0n, 5n, 0n], { value: 5n * P });
    expect(await world.read.balanceOf([S, IRON])).to.equal(6n);
    expect(await market.read.owed([D])).to.equal(fee(5n * P));
    expect(await world.read.balanceOf([market.address, IRON])).to.equal(0n);
  });

  it("rejecting seller is credited, buy never blocked", async () => {
    const { world, market, mb } = await loadFixture(deployWithSale);
    const rej = await hre.viem.deployContract("MonRejecter", [world.address, market.address, false]);
    await rej.write.gatherAndList([3n, P]); // listing 1
    await mb.write.buy([1n, 2n, 0n], { value: 2n * P });
    expect(await market.read.owed([rej.address])).to.equal(2n * P - fee(2n * P));
    const ev = await market.getEvents.Credited({ who: rej.address });
    expect(ev[0].args.amount).to.equal(2n * P - fee(2n * P));
  });

  it("reentrant seller cannot re-enter", async () => {
    const { world, market, mb, pub } = await loadFixture(deployWithSale);
    const rej = await hre.viem.deployContract("MonRejecter", [world.address, market.address, true]);
    await rej.write.gatherAndList([3n, P]); // listing 1
    await mb.write.buy([1n, 1n, 0n], { value: P });
    expect(await rej.read.reentered()).to.equal(false);
    expect(await pub.getBalance({ address: rej.address })).to.equal(P - fee(P));
    expect((await market.read.listings([0n]))[2]).to.equal(5n); // re-entry target untouched
    expect((await market.read.listings([1n]))[2]).to.equal(2n);
  });

  it("withdraw pays and zeroes", async () => {
    const { market, mb, md, pub, D } = await loadFixture(deployWithSale);
    await mb.write.buy([0n, 5n, 0n], { value: 5n * P });
    const owed = fee(5n * P);
    const before = await pub.getBalance({ address: D });
    const hash = await md.write.withdraw();
    const r = await pub.waitForTransactionReceipt({ hash });
    expect(await pub.getBalance({ address: D })).to.equal(before + owed - r.gasUsed * r.effectiveGasPrice);
    expect(await market.read.owed([D])).to.equal(0n);
    await expect(md.write.withdraw()).to.be.rejectedWith("NothingOwed");
  });
});
