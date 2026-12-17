// Run once, ideally on an offline machine.
const bip39 = require('bip39');
const { BIP32Factory } = require('bip32');
const bitcoin = require('bitcoinjs-lib');
const bip32 = BIP32Factory(require('tiny-secp256k1'));

const mnemonic = bip39.generateMnemonic(256);
const account = bip32
  .fromSeed(bip39.mnemonicToSeedSync(mnemonic), bitcoin.networks.testnet)
  .derivePath("m/84'/1'/0'");

console.log('MNEMONIC (write it down, never put it on the server):\n' + mnemonic);
console.log('\nPut this in .env:\nXPUB=' + account.neutered().toBase58());
