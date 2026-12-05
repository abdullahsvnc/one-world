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
