# TRI Pocket offline wallet lab

This separate mobile web app can create mainnet-format keys and sign a real
transaction. It has no node or broadcast service. **Use disposable test data
only. No independent audit or real-funds validation.** Never load a funded seed
or use the public test words to receive funds.

Use the wallet folder alone on a dedicated localhost or isolated HTTPS test
origin. Do not share an origin with the companion or other sites. There is
no public deployment. Load index.html, wait for offline availability, then
disconnect. Use a fresh browser profile. A compromised browser, keyboard,
extension or origin could expose secrets. Downloaded code and future service
worker updates must be trusted. JavaScript cannot guarantee memory erasure.

1. Choose Create wallet. Record all 24 words offline in order, the first address
   and path. Hide the words and type them back. New wallets use English BIP39,
   no extra passphrase and m/44'/2223'/0'/0/0. Set a separate local password.
2. Unlock to see the address and QR. The encrypted record is held in IndexedDB
   with AES-256-GCM and PBKDF2-SHA256 (600,000 iterations). The local password
   is not the recovery passphrase. The app clears the display when hidden or
   locked and after two minutes unlocked. Clearing site data destroys local
   storage. The browser can also evict it. There is no password reset.
3. In a second disposable profile select Restore from words. Supply the exact
   12, 15, 18, 21 or 24 English words, coin type, receiving index, known address, and
   optional original printable ASCII passphrase. The address must match. Record
   a new local password. The extra passphrase is needed on every unlock.
   Compare the full address before relying on any migration.

Unlock verifies the saved address first. Optionally select a different receiving
index (0–99999). Record each one. Desktop scan limits may hide higher indexes.
Only BIP44 account 0, external chain 0, one selected receiving index per unlock and
compressed TRI P2PKH keys are supported. Classic Qt restore uses the current
path and an empty passphrase. Its older RPC metadata may say 2222. Legacy 2222
requires explicit compatible recovery software. Derivation tests do not prove
that desktop UIs discover every output. Do not replace an existing wallet or
assume a seed covers non-HD, imported, change, or unrelated keys. No wallet.dat
or WIF import, scanning, staking, live balances, or universal compatibility.

## Practice a payment

With a disposable wallet unlocked, choose Send → Try a practice payment.
Select both outputs. Review the 1.250000 TRI example, 0.000100 fee and
0.249900 change. Approve locally to exercise the signer. The parent is
deliberately invalid, so this creates no spendable transaction. End practice
clears the fields. Practice and imported outputs cannot be combined.

## Offline requests and signing

Receive → Create payment QR encodes the unlocked address and a six-decimal
TRI Pay amount. Send → Fill from link reads this format into editable fields.
Check the full recipient and amount before signing. A link does not identify
the recipient or prove ownership.

Paste up to 16 complete version-1 previous transactions in hex, one per line.
Find my outputs selects candidates by matching the unlocked P2PKH script.
The app hides outputs spent within the batch. It does not check the blockchain.
Select 1–16 outputs from this address. The maximum subtracts a conservative
fee of 100 millionths per 1,000-byte band, reserving space for both outputs.
Change goes to this same address. Review all input references, payment,
timestamp, fee and change before approving. Edits invalidate review.

Approval creates timestamped SIGHASH_ALL signed hex. Anyone with these bytes
can relay a valid spend. There is no automatic submission. No chain state,
maturity, unspent status, current relay policy or fee sufficiency is verified.
Do not use this lab for real transactions.

### Connected preview (separate build)
`dist/wallet-connected/` is a separate, experimental build that uses same-origin
public GET routes. Keep the offline signer on its own origin; never serve these
builds from the same origin. Use disposable wallets only. This preview does not
broadcast, and does not demonstrate mainnet settlement or independent chain verification.
A trusted staging service must provide:
- `/rest/chaininfo` and `/rest/address/{address}/{balance,utxos,txids}` as TRI7 JSON.
- `/rest/tx/{txid}.hex` as classic serialized TRI hex (text/plain).
Keep wallet RPC, write methods, secrets and all other daemon endpoints private.
The existing explorer public allowlist does not provide the raw-hex route; do
not expose the daemon to compensate. This needs a dedicated read-only proxy
and integration testing before any hosted rollout.

Refresh reports an indexed balance, transaction count, and confirmations at
the index height. It checks two chain/index anchors, validates parent txids
and matching output scripts and amounts, and only offers outputs actually
listed by the service. It rejects stale or incomplete indexes, inconsistent
responses, and expired views. This is not an SPV proof, a guarantee that an
output remains unspent, or proof of coinbase/stake maturity. Limits: 16
previous transactions, 100 matching outputs, one derived address, six decimals.
The user still selects inputs, reviews the fee, recipient and change, and signs
locally. Signed bytes are not relayed. The offline build retains its
network-disabled CSP.
