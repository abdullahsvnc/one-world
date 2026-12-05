// Vercel serverless gas drip: POST /api/drip {"address":"0x..."}
// Sends a little testnet MON to a burner wallet so a player can start from a QR code.
// Onboarding convenience only, NOT part of the protocol: it cannot touch game state.
//
// Env (set in the Vercel project, never in git): FUNDER_PRIVATE_KEY (testnet-only),
// FUNDER_DRIP_MON (default 0.5), FUNDER_REFILL_BELOW_MON (default 0.1).
//
// Limits: serverless has no memory between calls, so the only guard is the player's balance.
// Someone can drain the funder with many fresh wallets. Keep the funder balance small.
import { createPublicClient, createWalletClient, isAddress, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { monadTestnet } from "viem/chains";
import { transportFor } from "../sdk/world";

const DRIP = parseEther(process.env.FUNDER_DRIP_MON ?? "0.5");
const REFILL_BELOW = parseEther(process.env.FUNDER_REFILL_BELOW_MON ?? "0.1");

export default async function handler(req: any, res: any) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "POST") return res.status(405).send("POST only");
  try {
    const pk = process.env.FUNDER_PRIVATE_KEY as Hex | undefined;
    if (!pk) throw new Error("funder not configured");
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const address = body?.address as string;
    if (!address || !isAddress(address)) throw new Error("bad address");

    const transport = transportFor({ chain: "monad" });
    const pub = createPublicClient({ chain: monadTestnet, transport });
    if ((await pub.getBalance({ address: address as Address })) >= REFILL_BELOW) throw new Error("already has gas");

    const account = privateKeyToAccount(pk);
    const wallet = createWalletClient({ chain: monadTestnet, transport, account });
    // Parallel invocations can pick the same nonce; retry a few times with jitter.
    for (let attempt = 0; ; attempt++) {
      try {
        const hash = await wallet.sendTransaction({ to: address as Address, value: DRIP });
        return res.status(200).json({ hash });
      } catch (e) {
        const msg = e instanceof Error ? e.message.toLowerCase() : "";
        if (attempt >= 3 || !/nonce|replacement|already known/.test(msg)) throw e;
        await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
      }
    }
  } catch (e) {
    return res.status(400).send(e instanceof Error ? e.message : String(e));
  }
}
