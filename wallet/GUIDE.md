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

## Testnet-only payment submission lab

The separate `dist/wallet-testnet/` build is an experimental, local-only
wallet for disposable TRI testnet coins. It uses classic testnet P2PKH version
111 and the BIP44 test coin path `m/44'/1'/0'/0/index`, a distinct encrypted
vault/AAD, and no PWA service worker. It cannot open mainnet profiles. It is
not a Triangles mainnet recovery path or an approval to use live funds.
Neither mainnet wallet build contains the relay code.

Review and sign locally; only the separate “Submit signed testnet payment”
button can send the approved bytes. The lab rechecks the chain and the
exact inputs immediately before submitting to the classic
`POST /rest/tx/send` response contract. It verifies the returned txid and
never automatically retries. Status checks verify the raw txid, canonical
block at the reported height, and stable tip. A 404 is unknown, not proof
of rejection; a reorganization can reduce confirmations. Record the public
txid to check it again after reopening the wallet. No signed bytes are
persisted. Reported confirmations are not independent consensus proofs.

### Disposable native daemon verification (for Hermes)

The repository tests use an in-memory, synthetic classic REST service and
independently check the signed transaction format/signature. They do NOT
yet prove that a real daemon accepts, mines, or spends the transaction.

1. Build/test the exact reviewed commit. Use a fresh classic TRI **testnet**
   daemon and disposable data directory in a network-isolated VM or container
   with loopback only and no access to production wallets or peers. Verify
   the daemon is testnet, address indexing is enabled and the relevant raw
   transactions are available. The classic source uses the same genesis hash
   for its test and main chains; a genesis check alone is insufficient.
   Never point the harness at mainnet, even if only using test credentials.
2. Build Pocket with `npm ci --ignore-scripts --no-audit --no-fund` and
   `npm run build`. Run the local test gateway only inside that isolated
   environment:
   `node wallet/testnet-gateway.mjs --isolated-testnet <daemon REST port>`.
   It binds a random 127.0.0.1 port, checks the daemon's testnet identity and
   only forwards the narrow public testnet REST routes. The flag is an
   operator attestation, not a guarantee that the daemon has no external
   peers. No remote hosting, no daemon credentials or wallet RPC in the app.
3. Use a newly generated **disposable** testnet wallet and locally generated
   test coins. Verify receipt after maturity, select a known unspent output,
   review destination, amount and fee, sign, then explicitly submit once.
   Confirm the native daemon accepts the exact txid and that the recipient
   and change are correct. If native mining/funding is unavailable, report
   the blocker rather than changing consensus or using mainnet.
4. Observe native block inclusion and confirmation updates, restart the
   daemon and wallet, look up the public txid, and exercise an isolated
   reorg or missing transaction. Test bad network, unavailable index,
   rejected or ambiguous submission, and stale inputs. Do not retry an
   unknown submission automatically. Report the exact tested commit,
   classic daemon version, synthetic/disposable test evidence and failures.
   Never report keys, phrases, credentials or private logs.
5. No real funds, production deployment, release, or claim of mainnet readiness
   until native acceptance, recovery and security review are independently verified.

### Automated native acceptance (opt-in)

The `npm run test:native` entry exercises the actual testnet browser lab against
an independently started, disposable Classic daemon. It requires the reviewed
Classic source built with `-DENABLE_ISOLATED_TESTNET=ON` (not a release build),
with `testnetstatus`, `testnetgenerate` and `testnetfork` available. Build Pocket
and install Chromium/dependencies before entering an isolated network namespace.
For a Linux host supporting user/network namespaces, for example:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
./node_modules/.bin/playwright-core install chromium
# Substitute the absolute paths to your reviewed native build and Chromium.
TRI_TESTNET_DAEMON=/abs/trianglesd \
TRI_TESTNET_CLI=/abs/triangles-cli TRI_CHROME=/abs/chrome \
unshare --user --map-root-user --net sh -eu -c 'ip link set lo up; npm run test:native'
```

Alternatively use a dedicated no-network VM/container with loopback only and
preinstalled dependencies. The runner refuses any non-loopback interfaces,
creates private disposable data and RPC credentials, requires testnet and zero
peers before mutations, tests the compile-only isolation RPC, and deletes its
lab on exit. It does not accept a public service, existing wallet, or funded
seed. It exercises mined funding, exact browser-signed transaction relay,
recipient/change/fee, three native confirmations, node outage and restart,
wallet reopening, stale-input rejection without a POST, and a competing-branch
reorg with a non-confirmed receipt, and address index unavailable after a
separate daemon restart. Only public disposable transaction/block IDs
are printed on full success. Missing executable, browser or network isolation,
mining failure, native API mismatch or unreproduced branch is a failing test,
not a synthetic pass. Existing mock tests remain separate (including wrong
network and ambiguous submission, which remain separate mock evidence).

## Mainnet connected-wallet staging gateway

`wallet/chain-gateway.mjs` implements the read-only dependency above. Run it
with Node 24 on a private staging host with a loopback TRI7 REST index and a
separate loopback Classic REST node:

```sh
node wallet/chain-gateway.mjs <TRI7 REST port> <Classic REST port> <staging listen port>
```

The gateway binds to loopback only. Route the allowed `/rest/` paths from a
dedicated staging origin serving only `dist/wallet-connected/`. Never expose
either daemon, mount wallet folders together, or log address lookups. The
gateway accepts only GET for chain identity, address data and hash-checked
parent hex. It checks that both local nodes report mainnet and agree on the
tip before answering, and rejects evidence if the tip changes during a read.
It cannot publish or relay transactions, guarantee mainnet spendability, or
prove chain consensus. Keep disposable profiles; live-funds readiness remains
separate. Confirm exact node versions, REST configuration, compatible index
data, capacity and operational access controls before any rollout.

The separate operator-side `wallet/classic-relay.mjs` transport can hand
signed bytes to Classic’s private JSON-RPC interface. It has no listener,
browser controls, generic RPC forwarding, or default spend policy. The caller
must provide an independently reviewed spend policy bound to the exact bytes
and current Classic mainnet tip. It checks the tip again immediately before
the single send attempt, and returns an unknown outcome if Classic does not
confirm the expected transaction ID. Do not wire it to a public service until
spend validation, authorization, confirmation tracking and recovery have been
verified. Tests inject a fake Classic process; they do not transmit on mainnet.

`wallet/mainnet-spend-policy.mjs` binds the operator’s authenticated approval
record to the submitted transaction. It validates exact signed bytes against
the stored transaction ID, recipient, change, input order, and fee. It requires
an authoritative Classic chain-and-mempool snapshot including the same tip,
per-input script and atomic amount, pending-spend and reward flags, confirmations,
and the native minimum relay fee. For this first candidate, reward outputs are
not supported. An address-index response is **not** that snapshot. No browser
can call this policy directly; host authentication, closure construction from
the trusted approval store, native lookup and secure deployment remain separate.

### Durable submission record (private operator only)

The relay requires an authenticated, server-issued approval ID and a
`wallet/submission-journal.mjs` handle. Explicitly initialize it once, then
open the same SQLite file on every start. Use one shared local file in a
0700 directory owned by the service account. Never silently initialize a
missing database, switch to a fresh copy, or restore a stale backup and
resume submitting. There is no automatic recovery or retry here.

The journal commits an `unknown` record immediately before the RPC send. Both
approval ID and transaction ID are unique, even across process restarts.
An exact node acknowledgement changes the record to `accepted`; that does
not mean confirmed or still canonical. A crash, missing reply, or failed
journal update leaves the payment ambiguous. Neither status permits replay.
Reconcile the recorded transaction ID against an authoritative Classic node
before deciding what happened. A native canonical receipt reader and operator
recovery workflow are still required. The journal stores no signing material
or transaction bytes, and is not exposed to browser requests.

The operator receipt reader uses the journal's transaction ID, Classic
`getrawtransaction`, `getblock`, and canonical `getblockhash` lookups. It
requires a fresh best block from a separately trusted source that the host
checks independently of this Classic endpoint. It verifies the exact
transaction bytes and block inclusion at a stable matching tip. Index
absence, a mempool-only reply, and reorgs all leave the result unknown
rather than permitting a second payment. No endpoint, receipt mutation,
or native anchor provider is enabled here. The receipt reader was tested
with synthetic RPC replies, not with a live wallet.

Both send and receipt paths require an independent trusted tip. A private
Classic anchor adapter is available for an operator-configured, separately
administered validator or a trusted local tunnel to one. It accepts only a
different loopback endpoint, checks the TRI mainnet genesis and canonical
best hash, and rejects old headers or a moving tip. A different port does
not by itself establish independence. Do not point two ports at the same
daemon. The relay rechecks local agreement after spend proof and before
recording an attempt. A node reporting equal block and header counts is
not sufficient. No independent endpoint or credentials have been set up.

The private operator service accepts an approval ID and host-authenticated
context rather than transaction bytes from a request. It loads the exact
signed payment from an owner-scoped host approval store, binds it to the
same authenticated session and expiry, and revalidates the record just
before recording a send attempt. Receipt reads require the stored owner and
a valid session. No HTTP route or browser integration is provided.

For a private Unix operator host, `wallet/operator-approval-store.mjs` provides
the two callbacks, backed by a local SQLite database. Initialize it once in a
service-owned private directory, separate from the attempt journal. Do not
copy these databases onto shared storage or restore older copies to a live
operator. The host must authenticate an owner independently before calling
`issueSession`, keep the returned credential secret and out of logs/URLs, and
record only the exact transaction explicitly approved by that owner with
`authorizePayment`. These two functions are trusted-host operations, not
remote endpoints. Credentials, approval IDs and session bindings are issued
by the store; a different session cannot submit the owner's payment. The
approval expires at the earlier of session expiry and two minutes. Call
`scrubExpired` on a private host timer so stored signed bytes are not kept
between requests; receipt ownership remains after the bytes are removed.
Treat the database and its journal files as sensitive and exclude them from
ordinary backups. SQLite row scrubbing is not media sanitization. The store
does not establish identity, add the review ceremony, configure either
validator, or demonstrate private deployment.

The operator's default input provider uses Classic's opt-in
`getoutpointsnapshot` (Classic TRI #55), over the private authenticated
loopback RPC already configured for the operator. This is not an independent
tip source and does not reserve an output. It rejects wrong networks,
mismatched tips, absent/reordered inputs and malformed data; the spend policy
separately rejects reward outputs and pending spends and checks the exact fee.
No browser bundle exposes the RPC. A patched Classic binary, independently
trusted tip source, protected operator host and actual staging remain required.

### Private operator startup check

`wallet/private-operator-runtime.mjs` connects the private approval store and
attempt journal to distinct Classic RPC endpoints. On a non-root service
account, initialize the two databases once as described above, then put
`operator.json` in a service-owned private directory. The file must be owned
by that account, mode 0600, and not symlinked. It accepts these fields only:

- `primary` and `validator`: each contains `port`, `username` and `password`.
  Both ports are local loopback ports, must differ, and must use different
  RPC passwords. The host operator must independently verify that the
  validator is separately administered; two ports alone do not establish this.
- `approvals` and `journal`: absolute paths to the distinct initialized
  approval and attempt databases.
- `maxFeeAtoms`: explicit positive atomic-unit fee limit as a decimal string.

Run `node wallet/private-operator-runtime.mjs check /absolute/operator.json`
to check store access and current agreement between the configured nodes.
The command issues only read-only RPCs, never accepts a transaction, and
does not certify staging, independence, address-index coverage, or release
readiness. A trusted local host can import `openPrivateOperatorRuntime` to
connect the operator after its own verified authentication and review
ceremony. Never expose the returned trusted-host methods through a public API.

The local restart rehearsal (`node --test wallet/private-operator-restart.test.mjs`)
uses an actual operator subprocess and persistent approval/journal files with
controlled loopback RPC responses only. It interrupts the subprocess after the
test transport records the attempted send, then confirms that restarting the
operator never sends it again. A simulated canonical receipt can be read and
returns to unknown after a simulated reorg without restoring permission to send.
This is not a native payment, a production server check, or a substitute for the
host's actual identity and payment approval interface.
