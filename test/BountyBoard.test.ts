import { expect } from "chai";
import hre from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { encodeAbiParameters, parseAbiParameters } from "viem";

const GOLD = 0n, IRON = 1n, WOOD = 2n;
const post = (item: bigint, amount: bigint) =>
  encodeAbiParameters(parseAbiParameters("uint8, uint256, uint256"), [1, item, amount]);
const fill = (id: bigint) => encodeAbiParameters(parseAbiParameters("uint8, uint256, uint256"), [2, id, 0n]);

async function deploy() {
  const world = await hre.viem.deployContract("WorldCore");
  const board = await hre.viem.deployContract("BountyBoard", [world.address]);
  const [buyer, seller, stranger] = await hre.viem.getWalletClients();
  const as = (w: typeof buyer) => hre.viem.getContractAt("WorldCore", world.address, { client: { wallet: w } });
  const asBoard = (w: typeof buyer) => hre.viem.getContractAt("BountyBoard", board.address, { client: { wallet: w } });
  const wb = await as(buyer), ws = await as(seller);
  await wb.write.gather([4n]); // buyer joins: 40 gold
  await ws.write.gather([0n]); // seller joins: 40 gold, 3 iron
  await ws.write.gather([0n]); // 6 iron
  return { world, board, buyer, seller, stranger, wb, ws, bb: await asBoard(buyer), bs: await asBoard(stranger) };
}

describe("BountyBoard (third-party example)", () => {
  it("buy order by push: post, partial fill, cancel refunds the rest", async () => {
    const { world, board, buyer, seller, wb, ws, bb } = await loadFixture(deploy);
    const B = buyer.account.address, S = seller.account.address;

    // buyer wants 5 iron at 2 gold: pushes 10 gold with the intent
    await wb.write.safeTransferFrom([B, board.address, GOLD, 10n, post(IRON, 5n)]);
    expect(await world.read.balanceOf([board.address, GOLD])).to.equal(10n);

    // seller pushes 3 iron into bounty 0
    await ws.write.safeTransferFrom([S, board.address, IRON, 3n, fill(0n)]);
    expect(await world.read.balanceOf([B, IRON])).to.equal(3n);
    expect(await world.read.balanceOf([S, GOLD])).to.equal(46n);
    expect((await board.read.bounties([0n]))[2]).to.equal(2n);

    await bb.write.cancel([0n]);
    expect(await world.read.balanceOf([B, GOLD])).to.equal(34n); // 40 - 10 + 4
    expect(await world.read.balanceOf([board.address, GOLD])).to.equal(0n);
  });

  it("never needs setApprovalForAll", async () => {
    const { world, board, buyer, seller } = await loadFixture(deploy);
    expect(await world.read.isApprovedForAll([buyer.account.address, board.address])).to.equal(false);
    expect(await world.read.isApprovedForAll([seller.account.address, board.address])).to.equal(false);
  });

  it("rejects fake deposits that do not come from the world", async () => {
    const { bs, stranger } = await loadFixture(deploy);
    const me = stranger.account.address;
    await expect(bs.write.onERC1155Received([me, me, GOLD, 1000n, post(IRON, 10n)])).to.be.rejectedWith("NotWorld");
  });

  it("rejects wrong item, overfill, bad intent and batches", async () => {
    const { board, buyer, seller, wb, ws } = await loadFixture(deploy);
    const B = buyer.account.address, S = seller.account.address;
    await wb.write.safeTransferFrom([B, board.address, GOLD, 10n, post(IRON, 5n)]);

    await ws.write.gather([4n]); // seller gets wood
    await expect(ws.write.safeTransferFrom([S, board.address, WOOD, 1n, fill(0n)])).to.be.rejectedWith("BadItem");
    await expect(ws.write.safeTransferFrom([S, board.address, IRON, 6n, fill(0n)])).to.be.rejectedWith("BadAmount");
    await expect(ws.write.safeTransferFrom([S, board.address, IRON, 1n, "0x"])).to.be.rejected;
    await expect(ws.write.safeTransferFrom([S, board.address, IRON, 1n, post(IRON, 1n)])).to.be.rejectedWith("BadItem");
    await expect(ws.write.safeBatchTransferFrom([S, board.address, [IRON], [1n], fill(0n)])).to.be.rejected;
    // price must divide evenly, and gold cannot be the wanted item
    await expect(wb.write.safeTransferFrom([B, board.address, GOLD, 7n, post(IRON, 2n)])).to.be.rejectedWith("BadAmount");
    await expect(wb.write.safeTransferFrom([B, board.address, GOLD, 4n, post(GOLD, 2n)])).to.be.rejectedWith("BadItem");
  });

  it("only the buyer can cancel, and only once", async () => {
    const { board, buyer, wb, bs, bb } = await loadFixture(deploy);
    await wb.write.safeTransferFrom([buyer.account.address, board.address, GOLD, 10n, post(IRON, 5n)]);
    await expect(bs.write.cancel([0n])).to.be.rejectedWith("NotBuyer");
    await bb.write.cancel([0n]);
    await expect(bb.write.cancel([0n])).to.be.rejectedWith("BountyEmpty");
  });
});
