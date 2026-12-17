// Watch-only: the server can create addresses but cannot spend from them.
const { BIP32Factory } = require('bip32');
const bitcoin = require('bitcoinjs-lib');
const bip32 = BIP32Factory(require('tiny-secp256k1'));

const network = bitcoin.networks.testnet; // testnet4 uses the same tb1 format
if (!process.env.XPUB) throw new Error('XPUB missing in .env');
const account = bip32.fromBase58(process.env.XPUB, network);
if (!account.isNeutered()) throw new Error('XPUB must be a public key, not a private key');
const receive = account.derive(0);

function addressFor(userId) {
  const pubkey = Buffer.from(receive.derive(userId).publicKey);
  return bitcoin.payments.p2wpkh({ pubkey, network }).address;
}

module.exports = { addressFor };
