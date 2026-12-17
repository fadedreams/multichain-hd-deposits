const express = require("express");
const fs = require("fs");
const QRCode = require("qrcode");
const { JsonRpcProvider, HDNodeWallet, formatEther } = require("ethers");

if (!process.env.XPUB) { console.error("Set XPUB in .env first (run: node gen-xpub.js)"); process.exit(1); }

// ---- CONFIG ----
const CHAIN_ID = 97;                                  // BNB Smart Chain Testnet (mainnet = 56)
const RPC_URL = process.env.RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CONFIRMATIONS = 5;                              // blocks needed before a deposit is credited
const MIN_DEPOSIT_WEI = 100_000_000_000_000n;         // 0.0001 tBNB, ignore dust below this
const CHECK_EVERY_MS = 5000;
const MAX_BLOCKS_PER_CYCLE = 40;
const MAX_MISSING_RECEIPTS = 30;                      // give up on a deposit whose receipt never shows up
const DB_FILE = "wallet-db.json";

// ---- HD WALLET (public key only) ----
// XPUB is the extended PUBLIC key at m/44'/60'/0'/0. The server can derive addresses from it
// but can never spend from them. Address for user index i = m/44'/60'/0'/0/i
let ROOT;
try {
  ROOT = HDNodeWallet.fromExtendedKey(process.env.XPUB.trim());
} catch (e) {
  console.error("XPUB is not a valid extended key:", e.message);
  process.exit(1);
}
if (ROOT.privateKey) {
  console.error("That looks like a PRIVATE extended key (xprv). Refusing to run. Use the xpub only.");
  process.exit(1);
}
const deriveAddress = (index) => ROOT.deriveChild(index).address;

const provider = new JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true });

// ---- STORAGE (use a real database in production) ----
// users:    userId -> { userId, index, address, balanceWei, createdAt }
// deposits: txHash -> { txHash, userId, address, wei, blockNumber, status, missing, seenAt }
//           status: confirming | credited | failed | dropped
let db = { lastScanned: null, nextIndex: 0, users: {}, deposits: {} };
if (fs.existsSync(DB_FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) };
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

// address (lowercase) -> userId, the lookup the scanner uses
const addrToUser = new Map();
for (const u of Object.values(db.users)) addrToUser.set(u.address.toLowerCase(), u.userId);

const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const validUserId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !RESERVED.has(id);

function getOrCreateUser(userId) {
  if (Object.hasOwn(db.users, userId)) return db.users[userId];
  const index = db.nextIndex;
  if (index >= 0x80000000) throw new Error("Derivation index space exhausted");
  db.nextIndex = index + 1;
  const user = {
    userId,
    index,                         // never reused, so one address belongs to exactly one user forever
    address: deriveAddress(index),
    balanceWei: "0",
    createdAt: Date.now(),
  };
  db.users[userId] = user;
  addrToUser.set(user.address.toLowerCase(), userId);
  save();
  return user;
}

// Called once when a deposit is confirmed and the user's balance has been credited.
function onDeposit(user, deposit) {
  console.log(`CREDITED: user=${user.userId} +${formatEther(BigInt(deposit.wei))} tBNB tx=${deposit.txHash}`);
  // TODO: update your real database, send an email, unlock the product, etc.
}

// ---- BLOCK SCANNER ----
let scanning = false;

async function scanOnce() {
  const latest = await provider.getBlockNumber();
  if (db.lastScanned === null) { db.lastScanned = latest; save(); }

  // 1) Look through new blocks for transfers to ANY user deposit address
  const to = Math.min(latest, db.lastScanned + MAX_BLOCKS_PER_CYCLE);
  for (let n = db.lastScanned + 1; n <= to; n++) {
    const block = await provider.send("eth_getBlockByNumber", ["0x" + n.toString(16), true]);
    if (!block) break; // not available yet, try again next cycle
    for (const tx of block.transactions) {
      if (!tx.to) continue;
      const userId = addrToUser.get(tx.to.toLowerCase());   // "which address received money?"
      if (!userId) continue;
      const value = BigInt(tx.value);
      if (value < MIN_DEPOSIT_WEI) continue;
      const hash = tx.hash.toLowerCase();
      if (db.deposits[hash]) continue;                       // already recorded
      db.deposits[hash] = {
        txHash: hash,
        userId,
        address: db.users[userId].address,
        wei: value.toString(),
        blockNumber: n,
        status: "confirming",
        missing: 0,
        seenAt: Date.now(),
      };
      console.log(`Deposit seen: user=${userId} ${formatEther(value)} tBNB tx=${hash}`);
    }
    db.lastScanned = n;
  }
  save();

  // 2) Credit deposits once they are deep enough (and still on the chain)
  for (const d of Object.values(db.deposits)) {
    if (d.status !== "confirming") continue;
    const receipt = await provider.getTransactionReceipt(d.txHash);
    if (!receipt) {                       // node lag or a reorg, retry for a while
      d.missing = (d.missing || 0) + 1;
      if (d.missing >= MAX_MISSING_RECEIPTS) d.status = "dropped";
      save();
      continue;
    }
    d.missing = 0;
    if (receipt.status !== 1) { d.status = "failed"; save(); continue; }
    d.blockNumber = receipt.blockNumber;  // follows the tx if a reorg moved it
    if (latest - receipt.blockNumber + 1 >= CONFIRMATIONS) {
      const user = db.users[d.userId];
      user.balanceWei = (BigInt(user.balanceWei) + BigInt(d.wei)).toString();
      d.status = "credited";
      save();                             // status and balance are saved together, so no double credit
      onDeposit(user, d);
    } else {
      save();
    }
  }

  return latest - db.lastScanned; // how many blocks we are still behind
}

async function scanLoop() {
  let delay = CHECK_EVERY_MS;
  if (!scanning) {
    scanning = true;
    try {
      const behind = await scanOnce();
      if (behind > 0) delay = 200; // catch up quickly
    } catch (e) {
      console.error("Scan failed:", e.message);
    } finally {
      scanning = false;
    }
  }
  setTimeout(scanLoop, delay);
}

// ---- WEB SERVER ----
const app = express();
app.use(express.json());
app.use(express.static("public"));
app.get("/", (req, res) => res.redirect("/bnb.html"));

async function userView(user, withQr) {
  const deposits = Object.values(db.deposits)
    .filter((d) => d.userId === user.userId)
    .sort((a, b) => b.seenAt - a.seenAt)
    .slice(0, 20)
    .map((d) => ({ txHash: d.txHash, amount: formatEther(BigInt(d.wei)), status: d.status }));
  const view = {
    userId: user.userId,
    address: user.address,
    balance: formatEther(BigInt(user.balanceWei)),
    deposits,
  };
  if (withQr) view.qr = await QRCode.toDataURL(`ethereum:${user.address}@${CHAIN_ID}`, { width: 300 });
  return view;
}

// DEMO ONLY: the userId comes from the request. In a real site, take it from the logged-in
// session (req.session.userId) and never trust one sent by the browser.
app.post("/api/deposit-address", async (req, res) => {
  try {
    const userId = req.body && req.body.userId;
    if (!validUserId(userId)) return res.status(400).json({ error: "Invalid user ID (letters, digits, _ and - only, max 64)" });
    res.json(await userView(getOrCreateUser(userId), true));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Could not get deposit address" });
  }
});

app.get("/api/user/:id", async (req, res) => {
  const id = req.params.id;
  if (!validUserId(id) || !Object.hasOwn(db.users, id)) return res.status(404).json({ error: "User not found" });
  res.json(await userView(db.users[id], false));
});

app.listen(3000, () => {
  console.log("Open http://localhost:3000/bnb.html");
  console.log("HD mode | chain", CHAIN_ID, "| users:", Object.keys(db.users).length, "| next index:", db.nextIndex);
  scanLoop();
});
