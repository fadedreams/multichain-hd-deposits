// Sweeps all confirmed coins from the users' addresses to one address.
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const bip39 = require('bip39');
const { BIP32Factory } = require('bip32');
const bitcoin = require('bitcoinjs-lib');
const bip32 = BIP32Factory(require('tiny-secp256k1'));

const API = 'https://mempool.space/testnet4/api';
const DEFAULT_TO = 'tb1qnqq2vy8n93emh7jx8ykt02cvn5gfacnm59sz04';
const network = bitcoin.networks.testnet;

async function api(route, options) {
  const r = await fetch(API + route, options);
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status}: ${text}`);
  return text;
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const to = (await rl.question(`Send to [${DEFAULT_TO}]: `)).trim() || DEFAULT_TO;
    bitcoin.address.toOutputScript(to, network); // throws if invalid

    const mnemonic = (await rl.question('Mnemonic (24 words): ')).trim();
    if (!bip39.validateMnemonic(mnemonic)) throw new Error('Invalid mnemonic');
    const receive = bip32
      .fromSeed(bip39.mnemonicToSeedSync(mnemonic), network)
      .derivePath("m/84'/1'/0'/0");

    const file = path.join(__dirname, '..', 'data', 'db.json');
    const { users } = JSON.parse(fs.readFileSync(file, 'utf8'));

    const psbt = new bitcoin.Psbt({ network });
    const signers = [];
    let total = 0;

    for (const user of Object.values(users)) {
      const node = receive.derive(user.id);
      const publicKey = Buffer.from(node.publicKey);
      const { address, output } = bitcoin.payments.p2wpkh({ pubkey: publicKey, network });
      if (address !== user.address) throw new Error(`Mnemonic doesn't match user ${user.id}'s address`);

      const utxos = JSON.parse(await api(`/address/${address}/utxo`));
      for (const u of utxos.filter((x) => x.status.confirmed)) {
        psbt.addInput({ hash: u.txid, index: u.vout, witnessUtxo: { script: output, value: u.value } });
        signers.push({ publicKey, sign: (h) => Buffer.from(node.sign(h)) });
        total += u.value;
      }
    }
    if (!signers.length) throw new Error('No confirmed coins to send');

    const { halfHourFee } = JSON.parse(await api('/v1/fees/recommended'));
    const rate = Math.max(1, halfHourFee);
    const fee = Math.ceil((11 + 68 * signers.length + 43) * rate); // estimated size x sat/vB
    const amount = total - fee;
    if (amount < 546) throw new Error(`Balance ${total} sats is too small for fee ${fee}`);

    console.log(`\nSend ${amount} sats to ${to}\nFee: ${fee} sats (${rate} sat/vB)`);
    if ((await rl.question('Type yes to send: ')).trim() !== 'yes') return console.log('Cancelled');

    psbt.addOutput({ address: to, value: amount });
    signers.forEach((signer, i) => psbt.signInput(i, signer));
    psbt.finalizeAllInputs();

    const txid = await api('/tx', { method: 'POST', body: psbt.extractTransaction().toHex() });
    console.log(`Sent: https://mempool.space/testnet4/tx/${txid}`);
  } finally {
    rl.close();
  }
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exitCode = 1;
});
