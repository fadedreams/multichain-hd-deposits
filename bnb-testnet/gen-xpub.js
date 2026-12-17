// Run this ONCE, on your own computer (never on the server).
// It prints the XPUB (safe for the server) and, if it generated a new wallet, the mnemonic (keep it OFFLINE).
//
//   node gen-xpub.js                       -> creates a brand new mnemonic
//   MNEMONIC="word1 word2 ..." node gen-xpub.js   -> uses your existing mnemonic
//
// Path used: m/44'/60'/0'/0  (the "external" chain of account 0). The server derives
// m/44'/60'/0'/0/{index} from the XPUB with no private key involved.

const { HDNodeWallet, Wallet } = require("ethers");

const generated = !process.env.MNEMONIC;
const phrase = process.env.MNEMONIC || Wallet.createRandom().mnemonic.phrase;

const account = HDNodeWallet.fromPhrase(phrase, undefined, "m/44'/60'/0'/0");
const xpub = account.neuter().extendedKey;

if (generated) {
  console.log("\nMNEMONIC (write it down, keep it OFFLINE, never put it on the server):\n");
  console.log(phrase);
}
console.log("\nXPUB (put this in .env as XPUB=...):\n");
console.log(xpub);
console.log("\nSanity check, deposit address for index 0:", account.deriveChild(0).address);
console.log("Sanity check, deposit address for index 1:", account.deriveChild(1).address);
console.log("");
