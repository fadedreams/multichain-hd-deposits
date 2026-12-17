// OPTIONAL. Moves the funds from the user deposit addresses to your merchant address.
// Needs the MNEMONIC, so run it ONLY on your own computer, never on the web server:
//
//   SWEEP_MNEMONIC="word1 word2 ..." node --env-file=.env sweep.js
//
// It needs wallet-db.json (copy it from the server) and XPUB / MERCHANT_ADDRESS in .env.

const fs = require("fs");
const { JsonRpcProvider, HDNodeWallet, getAddress, formatEther } = require("ethers");

const DB_FILE = "wallet-db.json";
const CHAIN_ID = 97;
const RPC_URL = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";

if (!process.env.SWEEP_MNEMONIC || !process.env.MERCHANT_ADDRESS || !process.env.XPUB) {
  console.error("Need SWEEP_MNEMONIC, MERCHANT_ADDRESS and XPUB");
  process.exit(1);
}

const MERCHANT = getAddress(process.env.MERCHANT_ADDRESS.toLowerCase());
const provider = new JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true });
const account = HDNodeWallet.fromPhrase(process.env.SWEEP_MNEMONIC, undefined, "m/44'/60'/0'/0");

if (account.neuter().extendedKey !== process.env.XPUB.trim()) {
  console.error("This mnemonic does not match the XPUB in .env. Stopping.");
  process.exit(1);
}

(async () => {
  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  const feeData = await provider.getFeeData();
  const gasPrice = feeData.gasPrice;
  const gasLimit = 21000n;                 // plain transfer
  const fee = gasLimit * gasPrice;

  for (const u of Object.values(db.users)) {
    const wallet = account.deriveChild(u.index).connect(provider);
    if (wallet.address !== u.address) { console.error("Address mismatch for", u.userId, "skipping"); continue; }

    const balance = await provider.getBalance(wallet.address);
    if (balance <= fee) { console.log(u.userId, "nothing to sweep"); continue; }

    const value = balance - fee;
    const tx = await wallet.sendTransaction({ to: MERCHANT, value, gasLimit, gasPrice });
    console.log(`user ${u.userId}: sweeping ${formatEther(value)} tBNB, tx ${tx.hash}`);
    await tx.wait();
  }
  console.log("Done.");
})().catch((e) => { console.error(e); process.exit(1); });
