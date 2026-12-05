// Gas drip for burner wallets. Sends a little testnet MON so a player can play from a QR code.
// This is onboarding convenience, NOT part of the protocol: it cannot touch game state.
// Use a testnet-only key with a small balance.
import "dotenv/config";
import http from "http";
import { createPublicClient, createWalletClient, http as rpc, isAddress, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { hardhat, monadTestnet } from "viem/chains";
import { transportFor } from "../sdk/world";

const local = process.argv.includes("--local");
const chain = local ? hardhat : monadTestnet;
// Local mode uses Hardhat's well-known public test account #9 (no real value anywhere).
const pk = (local
  ? "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6"
  : process.env.FUNDER_PRIVATE_KEY) as Hex | undefined;
if (!pk) throw new Error("FUNDER_PRIVATE_KEY missing in .env");

const account = privateKeyToAccount(pk, { nonceManager });
// Testnet: Ankr first, then the other public RPCs (one of them rate-limiting us must not stop drips).
const transport = local ? rpc("http://127.0.0.1:8545") : transportFor({ chain: "monad" });
const pub = createPublicClient({ chain, transport });
const wallet = createWalletClient({ chain, transport, account });
const DRIP = parseEther(process.env.FUNDER_DRIP_MON ?? "0.5");
const PORT = Number(process.env.FUNDER_PORT ?? 8787);
const MAX_DRIPS = Number(process.env.FUNDER_MAX_DRIPS ?? 300); // hard stop for the whole event

const served = new Set<string>();

const server = http.createServer(async (req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") return res.end();
  if (req.method !== "POST" || req.url !== "/drip") {
    res.statusCode = 404;
    return res.end("not found");
  }
  let body = "";
  req.on("data", (c) => (body += c).length > 1000 && req.destroy());
  req.on("end", async () => {
    try {
      const { address } = JSON.parse(body) as { address: string };
      if (!isAddress(address)) throw new Error("bad address");
      const key = address.toLowerCase();
      if (served.has(key)) throw new Error("already funded");
      if (served.size >= MAX_DRIPS) throw new Error("drip budget used up");
      if ((await pub.getBalance({ address: address as Address })) >= DRIP) throw new Error("already has gas");
      served.add(key);
      let hash: Hex;
      try {
        hash = await wallet.sendTransaction({ to: address as Address, value: DRIP });
      } catch (e) {
        served.delete(key); // a failed send must not block this player forever
        throw e;
      }
      console.log("drip", address, hash);
      res.end(JSON.stringify({ hash }));
    } catch (e) {
      res.statusCode = 400;
      res.end(e instanceof Error ? e.message : String(e));
    }
  });
});

server.listen(PORT, () => console.log(`funder on :${PORT} (${chain.name}) from ${account.address}`));
