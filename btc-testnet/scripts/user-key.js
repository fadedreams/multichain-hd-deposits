// Run offline to get the private key for one user's address: npm run user-key -- 5
const readline = require('readline');
const bip39 = require('bip39');
const { BIP32Factory } = require('bip32');
const bitcoin = require('bitcoinjs-lib');
const bip32 = BIP32Factory(require('tiny-secp256k1'));

const id = Number(process.argv[2]);
const network = bitcoin.networks.testnet;
if (!Number.isInteger(id) || id < 1) throw new Error('Usage: npm run user-key -- <userId>');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('Mnemonic: ', (mnemonic) => {
  rl.close();
  if (!bip39.validateMnemonic(mnemonic.trim())) throw new Error('Invalid mnemonic');
  const node = bip32
    .fromSeed(bip39.mnemonicToSeedSync(mnemonic.trim()), network)
    .derivePath(`m/84'/1'/0'/0/${id}`);
  const { address } = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(node.publicKey), network });
  console.log({ address, wif: node.toWIF() });
});
