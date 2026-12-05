// Creates two fresh TESTNET-ONLY wallets (deployer + funder) and writes their keys into .env.
// The keys never reach the screen: only the public addresses are printed.
// It refuses to overwrite an .env that already has keys.
//
//   npx tsx scripts/new-wallets.ts
import fs from "fs";
import path from "path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const root = path.join(__dirname, "..");
const envPath = path.join(root, ".env");

if (fs.existsSync(envPath) && /^(DEPLOYER|FUNDER)_PRIVATE_KEY=0x/m.test(fs.readFileSync(envPath, "utf8"))) {
  console.error(".env already has keys. Nothing changed.");
  process.exit(1);
}

const deployer = generatePrivateKey();
const funder = generatePrivateKey();
const template = fs.readFileSync(path.join(root, ".env.example"), "utf8");
const env = template
  .replace(/^DEPLOYER_PRIVATE_KEY=.*$/m, `DEPLOYER_PRIVATE_KEY=${deployer}`)
  .replace(/^FUNDER_PRIVATE_KEY=.*$/m, `FUNDER_PRIVATE_KEY=${funder}`);
fs.writeFileSync(envPath, env, { mode: 0o600 });

console.log("Wrote .env with two new testnet-only wallets. Fund these addresses with testnet MON:");
console.log("  deployer:", privateKeyToAccount(deployer).address);
console.log("  funder:  ", privateKeyToAccount(funder).address);
