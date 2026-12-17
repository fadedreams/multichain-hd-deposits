# BNB Testnet Deposits

A small Express module that gives each user their own **BNB Smart Chain testnet** deposit address (chain ID 97) and credits their balance automatically when they send **tBNB** (free test BNB).

Addresses come from a BIP-44 HD wallet (`m/44'/60'/0'/0/{index}`). The server holds only the **XPUB** (extended public key), so it can create addresses but can **never spend** from them. A block scanner reads every new block and checks whether any transfer pays one of the user addresses.

> **Testnet only.** This is a learning project. The sign-up flow, the user identity, and the balance logic are demo code and are not production-ready. See [Before going live](#before-going-live-mainnet).

---

## Features

- Watch-only HD derivation: one address per user, indexes never reused
- Block scanner that reads each new block with full transactions
- Confirmation-gated crediting (5 confirmations)
- Idempotent crediting: each deposit is keyed by its transaction hash, so it can't be credited twice
- Deposit status tracking: `confirming`, `credited`, `failed`, `dropped`
- Persistent JSON storage, saved after every change, so restarts neither lose nor re-credit deposits
- MetaMask payment button, QR code, and a manual send option
- Optional offline sweep script that moves funds to a merchant address

---

## How it works

1. **Offline, once:** `node gen-xpub.js` creates a 12-word mnemonic and prints the XPUB. The mnemonic stays offline. The XPUB goes into `.env`.
2. **Sign-up:** the page asks for a user ID. The server assigns the next free index and derives that user's address from the XPUB. The address belongs to that user forever.
3. **Payment:** the user sends tBNB to the address, using MetaMask, the QR code, or a manual transfer.
4. **Scanning:** the scanner checks each new block for transfers to any user address and records them as `confirming` deposits. Transfers below 0.0001 tBNB are ignored.
5. **Crediting:** after 5 confirmations, the scanner checks that the transaction is still on chain and succeeded. It then adds the amount to the user's balance and calls `onDeposit()`.
6. **Sweeping (optional):** `sweep.js`, run on your own computer, moves the funds to your merchant address.

The browser only displays data. It never decides that a payment happened.

---

## Project files

| File | Purpose |
|------|---------|
| `server-bnb.js` | Web server, address derivation, block scanner, balances |
| `public/bnb.html` | Deposit page: address, QR code, MetaMask button, balance, history |
| `gen-xpub.js` | Run once, offline: creates the mnemonic and XPUB |
| `sweep.js` | Optional, offline: moves funds from user addresses to the merchant address |
| `package.json` | Dependencies and npm scripts |
| `wallet-db.json` | Created automatically: users, balances, deposits, scan position |
| `.env` | Your settings. Never commit it. |

---

## Requirements

- Node.js 20.6 or newer (needed for `--env-file`)
- MetaMask or another EVM wallet, for the payment button
- A terminal

---

## Setup

### 1. Install dependencies

```bash
cd bnb-testnet
npm install
```

### 2. Generate the wallet (offline, once)

Run this on your own computer, never on the server:

```bash
node gen-xpub.js
```

It prints:

- **MNEMONIC**: 12 words. Write them down and keep them **offline**. Never put them on the server, in `.env`, or in a chat. Anyone with them can take all the funds.
- **XPUB**: starts with `xpub...`. This is the only key the server needs.

To use a mnemonic you already have:

```bash
MNEMONIC="word1 word2 ... word12" node gen-xpub.js
```

Use a mnemonic dedicated to this project. Index 0 of this path matches the first account of a standard MetaMask wallet, so reusing your personal wallet would mix up addresses.

### 3. Create `.env`

```bash
cp .env.example .env
```

Then fill in your values:

```
XPUB=xpub...paste-your-xpub-here
MERCHANT_ADDRESS=0xYourMerchantPublicAddress
RPC_URL=
```

- `XPUB` is required by the server.
- `MERCHANT_ADDRESS` is used only by `sweep.js`.
- `RPC_URL` is optional. Leave it empty to use the default public testnet RPC.

`.env` is listed in the root `.gitignore`, so it won't be committed.

### 4. Get tBNB

1. Open the BNB Chain testnet faucet: https://www.bnbchain.org/en/testnet-faucet
2. Paste an address you control, such as one from MetaMask, and request tBNB.
3. Check the balance in MetaMask on **BNB Smart Chain Testnet**.

If a faucet fails, try another one or wait 24 hours.

### 5. Start the server

```bash
node --env-file=.env server-bnb.js
```

You should see:

```
Open http://localhost:3000/bnb.html
HD mode | chain 97 | users: 0 | next index: 0
```

---

## Test a deposit

1. Open **http://localhost:3000/bnb.html**.
2. Enter a user ID such as `demo1` and click **Get my deposit address**.
3. Send tBNB to the address, using any of these:
   - **Deposit with MetaMask**. The page adds and switches to the testnet for you.
   - Scan the QR code with a wallet set to BNB Smart Chain Testnet.
   - Copy the address and send manually. The minimum is 0.0001 tBNB.
4. The deposit appears in the list as `waiting for confirmations...`, then `credited` after about 15 to 30 seconds. The balance at the top goes up.
5. The server terminal prints `Deposit seen: ...`, then `CREDITED: ...`.

### The closed-page test

1. Get an address, then close the browser tab.
2. Send tBNB to that address from MetaMask.
3. The server terminal still prints `CREDITED:` with no browser open.
4. Reopen the page. It remembers your user ID and shows the new balance.

---

## Sweep funds (optional)

Deposited funds stay on the user addresses until you move them. Sweeping needs the mnemonic, so **run it only on your own computer, never on the web server**.

1. Copy `wallet-db.json` from the server to your computer.
2. Make sure `.env` on your computer has `XPUB` and `MERCHANT_ADDRESS`.
3. Run:

```bash
SWEEP_MNEMONIC="word1 word2 ... word12" node --env-file=.env sweep.js
```

The script checks that the mnemonic matches your XPUB, then sends each address's balance, minus gas, to `MERCHANT_ADDRESS`.

---

## Code overview

### Address derivation (`server-bnb.js`)

```js
const ROOT = HDNodeWallet.fromExtendedKey(process.env.XPUB.trim());
const deriveAddress = (index) => ROOT.deriveChild(index).address;
```

Each new user gets `db.nextIndex` (0, 1, 2, ...), which is never reused. The user ID can be any string that matches `[A-Za-z0-9_-]{1,64}`. The server refuses to start if the key is a private key (`xprv`).

### The scanner

1. Reads the latest block number. On the first run it starts from the current block, so earlier transfers are not detected.
2. For up to 40 new blocks per cycle, it fetches each block with full transactions and checks each `tx.to` against the user address map.
3. A matching transfer of at least 0.0001 tBNB is saved as a deposit keyed by its transaction hash.
4. Each cycle, every `confirming` deposit is checked. Failed transactions become `failed`. Missing receipts are retried and eventually become `dropped`. After 5 confirmations, the balance is credited.
5. If the server is behind, for example after a restart, it runs every 200 ms until it catches up. Otherwise it runs every 5 seconds.

### API

| Endpoint | Description |
|----------|-------------|
| `POST /api/deposit-address` | Body `{ "userId": "demo1" }`. Creates the user if needed and returns address, balance, deposits, and QR code. |
| `GET /api/user/:id` | Returns balance and recent deposits. The page polls this every 3 seconds. |

### Persistence

Users, balances, deposits, and the last scanned block are saved to `wallet-db.json` after every change. A restart loses nothing and re-credits nothing.

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| `Set XPUB in .env first` | `.env` not loaded | Start with `node --env-file=.env server-bnb.js` |
| `XPUB is not a valid extended key` | Bad copy and paste | Copy the full `xpub...` line from the `gen-xpub.js` output again |
| `That looks like a PRIVATE extended key` | You used an `xprv` | Use the `xpub` only |
| `Scan failed: ...` repeating | Public RPC is rate-limited or down | Set another endpoint in `.env`, for example `RPC_URL=https://bnb-testnet.api.onfinality.io/public` |
| Deposit never shows up | Sent on the wrong network | Use **BNB Smart Chain Testnet** (chain ID 97), not mainnet (56) |
| Deposit never shows up | Amount below 0.0001 tBNB | Send at least 0.0001 tBNB |
| Deposit never shows up | Sent from a contract | Only plain transfers are detected, not internal transactions |
| Stuck on `waiting for confirmations` | Needs 5 blocks | Wait a little. Testnet blocks come every few seconds. |
| `EADDRINUSE` | Port 3000 is in use | Stop the other process, or change the port in `app.listen` |
| `No browser wallet found` | No MetaMask in this browser | Use the QR code or copy the address |
| `Invalid user ID` | Wrong characters or too long | Use letters, digits, `_`, and `-` only (max 64) |

---

## Before going live (mainnet)

- **Authentication:** take the user ID from the logged-in session, never from the request body.
- **Keys:** generate a new mnemonic for mainnet, keep it offline (ideally on hardware or paper), and never share it.
- **Network:** set `CHAIN_ID = 56`, use a paid mainnet RPC endpoint, and update `bnb.html` to chain `0x38`, BNB Smart Chain, currency BNB, and explorer `https://bscscan.com`. Test with a tiny amount first.
- **Storage:** replace `wallet-db.json` with SQLite or Postgres, and make balance updates atomic.
- **Crediting:** implement `onDeposit()` idempotently, keyed on the transaction hash.
- **RPC reliability:** public endpoints are rate-limited. Use a paid provider or your own node.
- **Tokens:** this handles native BNB only. BEP-20 tokens such as USDT need scanning of `Transfer` event logs, and each deposit address needs BNB for gas before it can be swept.
- **Contract transfers:** internal transactions from contracts are not detected.
- **Sweeping:** sweep regularly and offline, so funds don't sit on many addresses.
- **Legal:** check the tax and legal rules for accepting crypto where you operate.

---

## Glossary

- **tBNB**: free test BNB with no real value.
- **Mnemonic**: the 12 secret words that control all derived addresses. Keep offline.
- **XPUB**: extended public key. Lets the server derive addresses but not spend.
- **HD wallet (BIP-32/44)**: one seed produces unlimited addresses along a path such as `m/44'/60'/0'/0/{index}`.
- **Derivation index**: the number at the end of the path. One per user.
- **Chain ID 97**: BNB Smart Chain Testnet. Mainnet is 56.
- **Wei**: the smallest BNB unit. 1 BNB = 10^18 wei.
- **RPC**: the endpoint the server uses to read the blockchain.
- **Confirmation**: a block that includes your transaction. Each new block on top adds one.
- **Sweep**: moving funds from user deposit addresses to your main address.

---

