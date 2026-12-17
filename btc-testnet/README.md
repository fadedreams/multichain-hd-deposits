
# BTC Testnet Deposits

A small Express module that gives each user their own Bitcoin **testnet4** deposit address and credits their balance once a payment has enough confirmations.

Addresses come from a BIP-84 HD wallet (native SegWit, `tb1...`). The server holds only the **XPUB** (extended public key), so it can create addresses but can **never spend** from them. A block scanner reads every new block and checks whether any output pays one of the user addresses.

> **Testnet only.** This is a learning project. The sign-up endpoint, the balance logic, and the user identity are demo code and are not production-ready. See [Going to production](#going-to-production).

---

## Features

- Watch-only HD derivation: `m/84'/1'/0'/0/{userId}`, one address per user, never reused
- Block scanner over the mempool.space testnet4 API, with a WebSocket for new-block events and a 60-second polling fallback
- Confirmation-gated crediting (default 3 confirmations)
- Idempotent crediting: each output is keyed by `txid:vout`, so it can't be credited twice
- Persistent JSON storage with atomic writes (`fsync` + rename), so restarts neither lose nor re-credit deposits
- Live pending view (unconfirmed payments) in the browser, shown for display only
- Optional offline sweep script that moves funds to a merchant address

---

## How it works

1. **Offline, once:** `npm run generate` creates a 24-word mnemonic and prints the XPUB. The mnemonic stays offline. The XPUB goes into `.env`.
2. **Sign-up:** a user registers, gets the next free index, and receives an address derived from the XPUB. The server returns a random bearer token, and only its SHA-256 hash is stored.
3. **Payment:** the user sends tBNB... sorry, **tBTC** to their address from any wallet.
4. **Scanning:** the scanner reads new blocks up to `tip - CONFIRMATIONS + 1` and records every output that pays a known address.
5. **Crediting:** once a deposit is deep enough, its balance is credited, `creditUser()` runs, and the state is saved.

The browser never decides that a payment happened. It only displays what the server reports.

---

## Project structure

```
btc-testnet/
├── server.js          # Express API, auth, pending-view cache
├── src/
│   ├── db.js          # JSON storage with atomic saves
│   ├── wallet.js      # watch-only address derivation from XPUB
│   └── scanner.js     # block scanner, WebSocket trigger, crediting
├── scripts/
│   ├── generate-wallet.js  # run once, offline: mnemonic + XPUB
│   ├── user-key.js         # offline: show one user's address and WIF
│   └── send.js             # offline: sweep confirmed coins to one address
├── public/
│   └── index.html     # sign-up and deposit page
├── .env.example
└── package.json
```

---

## Requirements

- Node.js 20.6 or newer (needed for `--env-file`)
- npm
- A testnet4 wallet that can send tBTC (for example Sparrow or Electrum set to testnet4)

---

## Setup

### 1. Install dependencies

```bash
cd btc-testnet
npm install
```

### 2. Generate the wallet (offline, once)

Run this on your own computer, not on the server:

```bash
npm run generate
```

It prints:

- **MNEMONIC**: write it down and keep it offline. Anyone with it can spend every address.
- **XPUB**: starts with `xpub` or `tpub`. This is what the server needs.

### 3. Create `.env`

Copy the example and paste your XPUB:

```bash
cp .env.example .env
```

```
XPUB=tpub...paste-your-xpub-here
CONFIRMATIONS=3
PORT=3000
```

Never put the mnemonic in `.env`. The server refuses nothing else, so keep this rule yourself.

### 4. Start the server

```bash
npm start
```

Open **http://localhost:3000**, enter a name, and click **Create account**. The page shows your deposit address and QR code.

### 5. Get testnet4 coins

Request tBTC from a testnet4 faucet linked from https://mempool.space/testnet4, or ask a fellow tester. Send the coins to your own testnet4 wallet first.

### 6. Test a deposit

1. Send tBTC to the address shown on the page.
2. The page shows the payment as **Pending** right away.
3. After the required confirmations, it moves to **Confirmed**, and the server logs:

```
CREDIT user=1 sats=50000 output=<txid>:0
```

The scanner starts from the current tip, so payments made before the server's first start are not detected. Send your test payment after the server is running.

### 7. Sweep funds (optional)

Sweeping needs the mnemonic, so run it only on your own computer:

1. Copy `data/db.json` from the server to your computer.
2. Run:

```bash
npm run send
```

It asks for a destination address, then the mnemonic. It checks that the mnemonic matches each user's address, builds one transaction that spends all confirmed coins, shows the amount and fee, and waits for you to type `yes`.

---

## Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `XPUB` | (required) | Extended **public** key from `npm run generate` |
| `CONFIRMATIONS` | `3` | Blocks needed before a deposit is credited (minimum 1) |
| `PORT` | `3000` | HTTP port |

---

## API

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/api/users` | none | Body `{ "name": "..." }`. Creates a user and returns `{ "token": "..." }`. Shown once, so store it. |
| `GET` | `/api/me` | `Authorization: Bearer <token>` | Returns `id`, `name`, `address`, `balance` (sats), `pending`, `deposits`, `required` confirmations, and a `qr` data URL |

Example:

```bash
curl -X POST localhost:3000/api/users -H 'Content-Type: application/json' -d '{"name":"alice"}'
curl localhost:3000/api/me -H 'Authorization: Bearer <token>'
```

`balance` and deposit amounts are in **satoshis** (1 tBTC = 100,000,000 sats).

---

## npm scripts

| Script | Where to run | What it does |
|--------|--------------|--------------|
| `npm start` | Server | Starts the web server and the scanner |
| `npm run generate` | Offline | Creates a mnemonic and prints the XPUB |
| `npm run user-key -- <userId>` | Offline | Asks for the mnemonic, then prints one user's address and WIF private key. The WIF is secret. |
| `npm run send` | Offline | Sweeps confirmed coins from all users to one address |

---

## Security notes

- The server stores users, the hash of each token, and deposits, but **never** a private key or mnemonic.
- Keep the mnemonic offline. Only `send.js` and `user-key.js` need it, and only on your own machine.
- Keep `.env`, `data/`, and `wallet-db.json` out of version control (the `.gitignore` handles this).
- The sign-up endpoint has no password, rate limit, or verification. Anyone can create accounts up to the 10,000-user limit.

---

## Going to production

This project is a learning module. Before using it with real funds:

- **Authentication:** replace the demo sign-up with real login. Don't use a `userId` or name from the browser.
- **Storage:** replace `data/db.json` with Postgres or SQLite, and make balance updates atomic in a transaction.
- **Crediting:** implement `creditUser()` idempotently, keyed on the deposit id.
- **Reorgs:** deposits are rechecked against the chain, but deeper reorg handling needs review.
- **Infrastructure:** use your own node or a paid API instead of the public mempool.space endpoint, and add monitoring and retries.
- **Mainnet:** generate a new mnemonic, change the network in the code, and test with tiny amounts first.
- **Legal:** check the rules for accepting crypto where you operate.

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| `XPUB missing in .env` | `.env` not loaded | Run `npm start`, or check that `.env` exists in `btc-testnet/` |
| `XPUB must be a public key, not a private key` | You pasted an xprv or tprv | Use the XPUB or TPUB printed by `npm run generate` |
| `mempool.space returned 429` or `500` | Public API limits | Wait; the scanner retries with backoff |
| Deposit never appears | Sent on mainnet or to an old address | Use a testnet4 wallet and the address shown on the page |
| Deposit appears as pending but never confirms | Not enough blocks yet | Wait; testnet4 block times vary |
| `Mnemonic doesn't match user N's address` | Wrong mnemonic, or a different `db.json` | Use the mnemonic that generated the XPUB, and the matching database |
| `No confirmed coins to send` | Nothing confirmed yet | Wait for confirmations, then run again |
| `Balance ... is too small for fee` | Coins barely cover the fee | Fund the address with more tBTC |

---

