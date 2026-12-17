// Reads every new block and asks: "does any output pay one of our addresses?"
const WebSocket = require('ws');
const db = require('./db');

const API = 'https://mempool.space/testnet4/api';
const WS_URL = 'wss://mempool.space/testnet4/api/v1/ws';
const CONFIRMATIONS = Math.max(1, Number(process.env.CONFIRMATIONS) || 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(route, type = 'json') {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(API + route, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`mempool.space returned ${r.status}`);
      return await r[type]();
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(2000 * 2 ** attempt);
    }
  }
}

// Replace with your balance update. Must be idempotent (keyed on dep.id).
async function creditUser(dep) {
  console.log(`CREDIT user=${dep.userId} sats=${dep.sats} output=${dep.id}`);
}

async function creditPending() {
  for (const dep of Object.values(db.data.deposits)) {
    if (dep.credited) continue;
    await creditUser(dep);
    dep.credited = true;
    db.save();
  }
}

async function scanBlock(height) {
  const hash = await api(`/block-height/${height}`, 'text');
  const { tx_count } = await api(`/block/${hash}`);
  for (let start = 0; start < tx_count; start += 25) {
    for (const tx of await api(`/block/${hash}/txs/${start}`)) {
      tx.vout.forEach((out, n) => {
        const userId = db.byAddress.get(out.scriptpubkey_address);
        const id = `${tx.txid}:${n}`;
        if (!userId || db.data.deposits[id]) return;
        db.data.deposits[id] = { id, txid: tx.txid, userId, sats: out.value, height, credited: false };
      });
    }
    await sleep(250); // be gentle with the public API
  }
}

let running = false;
async function scan() {
  if (running) return;
  running = true;
  try {
    await creditPending();
    const tip = Number(await api('/blocks/tip/height', 'text'));
    const safe = tip - CONFIRMATIONS + 1; // newest block with enough confirmations
    if (db.data.lastHeight === null) db.data.lastHeight = safe - 1;
    for (let h = db.data.lastHeight + 1; h <= safe; h++) {
      await scanBlock(h);
      db.data.lastHeight = h;
      db.save(); // deposits and height are saved together
      await creditPending();
    }
  } catch (e) {
    console.error('scan failed, will retry:', e.message);
  } finally {
    running = false;
  }
}

function connect() {
  const ws = new WebSocket(WS_URL);
  let alive = true;
  let heartbeat;
  ws.on('open', () => {
    ws.send(JSON.stringify({ action: 'want', data: ['blocks'] }));
    heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 30000);
    scan();
  });
  ws.on('pong', () => (alive = true));
  ws.on('message', (raw) => {
    try { if (JSON.parse(raw).block) scan(); } catch {}
  });
  ws.on('error', (e) => console.error('WebSocket error:', e.message));
  ws.on('close', () => {
    clearInterval(heartbeat);
    setTimeout(connect, 5000);
  });
}

function start() {
  scan();
  connect();
  setInterval(scan, 60000); // fallback if the WebSocket misses a block
}

module.exports = { start, api, CONFIRMATIONS };
