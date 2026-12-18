# TRI Pocket

Standalone offline companion for Cryptographic Triangles. **Public fixtures
only. Never enter keys or recovery words. Do not pay preview invoices.**
The companion cannot sign. A separate experimental wallet build can sign locally.

The red triangle logo is the original Cryptographic Triangles artwork, shared
with the classic wallet and TRI7. See [artwork provenance](brand/README.md).

## Separate mobile wallet lab

See [wallet/GUIDE.md](wallet/GUIDE.md) before testing the separate `dist/wallet`
build. Use disposable phrases only. The wallet has its own isolated origin
and no extension integration. It supports encrypted creation and restore,
payment QR requests and offline signing with up to 16 inputs from one address.
Choose Send → Try a practice payment to test the complete flow with synthetic outputs. It has no chain
connection or broadcast feature. CI compares compressed public keys from
the pinned TRI7 and classic derivation modules with Pocket for current and
legacy paths. These are module tests, not desktop import or payment tests.

An additional `dist/wallet-connected` build uses a dedicated same-origin
read-only chain service to discover inputs, show indexed balances and
confirmations and prepare/sign transactions locally. It requires the
staging REST contract in the guide; there is no transaction broadcast or
independently verified mainnet settlement. Keep it isolated from the
offline build, and use only disposable wallets.

The separate testnet-only lab exercises explicit submission and confirmation
tracking against the classic REST contract on a dedicated loopback gateway.
It uses a different address version and vault; no mainnet build can submit.
See the [native daemon verification checklist](wallet/GUIDE.md#disposable-native-daemon-verification-for-hermes).
Synthetic tests are not native daemon evidence.

## Try the tested build

Download the TRI-Pocket-preview artifact from a successful
[Actions run](https://github.com/SamiAhmed7777/tri-pocket/actions/workflows/preview.yml)
and extract it. Keep the included notices.

* Desktop offline preview — open TRI-Pocket.html locally.
* Chromium — enable Developer mode on the Extensions page, select Load
  unpacked and choose the extension folder. This build has no site permissions.
  Use connect instead only for one-time sharing tests as described below.
* Mobile web app — the web folder is a self-contained PWA. Use an isolated
  HTTPS test origin or localhost, open index.html, wait for Available offline
  and use the browser install or Add to Home Screen option where supported.
  Only static files are cached. The app has no hosted service or public URL.
  Clear site data to discard cached files. No app store release is provided.

## Build from source

Use Node 24 and Chrome. Run `npm ci --ignore-scripts` and `npm test`.
For other Chrome paths set TRI_CHROME. For the optional unpacked Chromium
checks run `./node_modules/.bin/playwright-core install chromium`, then
`TRI_EXTENSION_TEST=1 npm test` on Linux. Use `npm run build` to generate
dist/ alone. Use a clean checkout for distribution tests.

Adapted from [triangles-sdk at f8db142](https://github.com/SamiAhmed7777/triangles-sdk/tree/f8db142054fdfb8cd88d83825fb74a9e290252bd/wallet).
The payment and ENS helpers and test vectors are vendored from that commit
under the included MIT license. No sibling checkout is needed.

## What to try

* Enter the SDK public test address TWrw4PfBWQkanfBfEVrAhLkhjyJaMQLNE6 and
  0.000001. Inspect the six-place URI under the QR. Do not pay it.
* In Exchange paste a public synthetic TRI7 SWAP/1 OFFER and optionally its
  signed ACCEPT. The preview checks both recovered compressed keys against
  mainnet P2PKH addresses, checks the 64-bit offer ID and compares expiration
  to the local clock. See check.mjs for disposable examples.
* Supported messages use single spaces, printable ASCII, no pipe in the nonce,
  uppercase ticker symbols, one TRI side within SDK limits, and expiry within
  30 days. Replies must come from a different address. Other formats fail closed.

Signatures only bind the displayed data to addresses. The reply signs a short
ID, not the full terms. Confirm both addresses and all terms independently.
There is no identity lookup, asset registry, payment verification, replay
tracking, balance, signing, message transport, trading or settlement.

## Porting boundaries

The MAZA mobile client separates device signing from a watch-only service.
Before building a native TRI signer, test current 2223 and legacy 2222 recovery
against TRI7 and compare timestamped transaction bytes with both TRI wallets.
Do not import MAZA's derivation path or transaction serializer. For the default browser
keep the preview isolated from sites. No persistent content scripts or injected provider.
Compare with TRI7's src/swap.rs and src/smsg.rs before extending the protocol.
Tests use synthetic JS signatures and exercise the popup as an offline page.
Native devices and TRI7-to-browser transport need separate verification.

## Pocket tools preview

All features are for public fixtures. No real orders or payments. The preview
does not verify ownership or settlement. Closing the popup clears the session.

* TRI Pay renders a QR, a six-decimal payment URI and fixed-amount donation
  link markup. Register sums up to 50 TRI prices with integer arithmetic.
  Clear sale removes the QR and inputs. These previews have no order ledger,
  exchange rate, automatic address allocation or paid state.
* Contacts require review before saving. Selecting a contact fills the
  destination and clears the prior amount. The Contacts adapter accepts
  an explicit ENS client and normalizer via preview and destination. It
  rechecks coin type 2223 before reuse. The offline builds have no provider
  and refuse .eth names. No online recipient lookup is enabled.
* Staking models a user-supplied snapshot. Weight and flags are diagnostics.
  Effective TRI-days are already age-adjusted, capped at the SDK amount limit
  for this example. The fee-free subsidy follows TRI7 src/stake.rs stake_reward
  and src/consensus.rs at 43b1275. It does not predict a win. History takes
  distinct synthetic IDs and net rewards only. There is no balance import.

### Optional Chromium Connect build

Load dist/connect instead of dist/extension only to test one-time address
sharing. The default extension and HTML preview do not connect. The separate
build requests activeTab and scripting, with no host permissions or background
worker. Open the popup on an HTTPS test site, enter a public fixture, review
the exact origin and address and explicitly choose Share once. The top-level
document receives a window message with type tri:address and address. A site
can retain or spoof such a message. Never treat it as proof of identity,
ownership, authorization or payment. No persistent grants or signing.

## Offline recovery compatibility

Open Recovery and choose Run offline check. Pocket derives the public BIP39
example (eleven occurrences of abandon, then about) for the two TRI7 receiving
paths. Indexes 0 and 1 use an empty passphrase. Index 2 uses the public test
passphrase `25th word`. The six expected addresses come from
[TRI7 seed_tests](https://github.com/SamiAhmed7777/tri7/blob/292cb41f92bf40fb81c95322b36ebed6ad7a3ff5/src/wallet.rs)
and match the [Python SDK fixtures](https://github.com/SamiAhmed7777/triangles-sdk/blob/f8db142054fdfb8cd88d83825fb74a9e290252bd/python/test_triangles.py).

The fixed test harness uses Web Crypto with Node native or browser Noble
primitives. It returns a report only after every address matches. It accepts
no wallet, mnemonic or user passphrase. It cannot check a personal backup,
recover funds, verify wallet file compatibility or import keys. Never reuse
this fixture code for private keys or send funds to public example addresses.

## Encrypted watch-only preview

Choose **Watch → Fill public example** and set a unique disposable demo password
of 12–128 characters. Unlock, load the example outputs and calculate the
unverified snapshot. Lock now, switching tools, hiding the page, or two
minutes of elapsed time clears the displayed address and snapshot. Background
tabs may delay timers. Reopen Watch and unlock to remove the profile.

One public address is saved per browser origin in IndexedDB. Each extension
has separate storage. Prefer the extension or the web app on a dedicated
test origin. Local HTML file storage varies by browser. Clearing site data,
removing an extension or losing the password can make the profile inaccessible.
There is no password reset. Session contacts remain separate.

Version 1 uses Web Crypto PBKDF2-SHA256 (600,000 iterations, random 16-byte
salt) and AES-256-GCM (random 12-byte IV, profile-specific authenticated
context). It is for public test addresses only. It cannot protect against
an untrusted page or device, recover private keys or guarantee memory erasure.
Never use a wallet password, seed or private key.

The optional snapshot accepts an array of up to 500 public test outputs in
the TRI7 RestUtxo shape. Each row needs address, height, outputIndex, txid,
script (lowercase P2PKH hex), and satoshis (integer millionths of TRI).
Duplicate outpoints or mismatched destinations reject the whole snapshot.
The app does not store output rows, contact a node or verify the chain.
This total cannot establish a balance, spendability or payment settlement.
