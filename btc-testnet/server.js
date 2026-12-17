const express = require('express');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const db = require('./src/db');
const { addressFor } = require('./src/wallet');
const scanner = require('./src/scanner');

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Demo sign-up. Replace with your real authentication.
app.post('/api/users', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'Name required' });
  if (db.data.nextId > 10000) return res.status(503).json({ error: 'User limit reached' });

  const id = db.data.nextId++;
  const token = crypto.randomBytes(32).toString('hex');
  const address = addressFor(id);
  db.data.users[id] = { id, name, address, tokenHash: hash(token) };
  db.byAddress.set(address, id);
  db.save();
  res.json({ token });
});

function auth(req, res, next) {
  const tokenHash = hash((req.get('authorization') || '').replace('Bearer ', ''));
  req.user = Object.values(db.data.users).find((u) => u.tokenHash === tokenHash);
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

// Unconfirmed or not-yet-deep-enough payments, for display only (never credited from here).
const cache = new Map();
async function pendingFor(user) {
  let hit = cache.get(user.id);
  if (!hit || Date.now() - hit.at > 15000) {
    hit = { at: Date.now(), txs: await scanner.api(`/address/${user.address}/txs`) };
    cache.set(user.id, hit);
  }
  return hit.txs
    .filter((t) => !t.status.confirmed || t.status.block_height > db.data.lastHeight)
    .map((t) => ({
      txid: t.txid,
      sats: t.vout.filter((o) => o.scriptpubkey_address === user.address)
                  .reduce((s, o) => s + o.value, 0),
    }))
    .filter((t) => t.sats > 0);
}

app.get('/api/me', auth, async (req, res) => {
  try {
    const { id, name, address } = req.user;
    const deposits = Object.values(db.data.deposits).filter((d) => d.userId === id);
    let pending = [];
    try { pending = await pendingFor(req.user); } catch (e) { console.error(e.message); }
    res.json({
      id, name, address, pending, deposits,
      balance: deposits.filter((d) => d.credited).reduce((s, d) => s + d.sats, 0),
      required: scanner.CONFIRMATIONS,
      qr: await QRCode.toDataURL(`bitcoin:${address}`),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
scanner.start();
