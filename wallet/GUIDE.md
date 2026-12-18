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

Offline spend takes one complete version-1 previous transaction, a zero-based
output index, recipient and amount. Review the outpoint, timestamp, fee
(0.000100 TRI), and change back to the same address. Approval creates
timestamped SIGHASH_ALL signed hex. Never share it unless you intend a spend.
No chain state, maturity, conflict, current relay policy or fee sufficiency is
verified. Do not use it for real transactions. There is no automatic submission.
