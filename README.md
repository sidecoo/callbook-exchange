# Callbook Exchange (`callbook-exchange`)

**Admin-free, oracle-free institutional dark-pool exchange on BNB Smart Chain — execute large orders in 60-second uniform batches without exposing order size or limit price.**

*Unaudited testnet software — BNB Chain Privacy Hackathon (Zama Track / Zama Developer Program Season 6).*

- **Live Web Terminal**: [https://callbook.sidecoo.com](https://callbook.sidecoo.com) (product hero + zero-wallet **Encrypt Sample Order Live** + live Chain-97 KMS proofs & forensic diff + `@zama-fhe/sdk` v3.9.2 trading with 6-minute coprocessor-lag retry, `userDecrypt` & revocable `IACL` delegation)
- **One-Command Live Audit**: `npm run verify:live` (zero dependencies, zero wallet, ~15s read-only audit of Chain-97 contracts, Batches `#3/#5/#7/#9/#11`, `484 B` calldata invariant, `BNB_ACL_HOST`, Sourcify 5/5, Zama Relayer v2, and Goldsky config)
- **Team Identity**: [`sidecoo`](https://sidecoo.com) — Binance Wallet Official Agent ID **#8** · Pioneer **#3** (`sidecoo.ai`)
- **Agent / Auditor Skill Docs**: [`/skill.md`](https://callbook.sidecoo.com/skill.md) · [`/llms.txt`](https://callbook.sidecoo.com/llms.txt)
- **Zama Stack & Institutional Compliance Pack**: [`docs/ZAMA_INTEGRATION.md`](docs/ZAMA_INTEGRATION.md) · [`goldsky/pipeline.yaml`](goldsky/pipeline.yaml) · [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
- **Demo Video**: [https://youtu.be/VRZhWmKpqRs](https://youtu.be/VRZhWmKpqRs)
- **GitHub Repository**: [https://github.com/sidecoo/callbook-exchange](https://github.com/sidecoo/callbook-exchange)
- **License**: [MIT License](LICENSE)

**Who it helps**: DeFi traders, market makers, and institutional treasuries on BNB Smart Chain who need protection against intra-batch order-flow copying, strategic late entry, and execution-order manipulation while retaining permissionless verifiability, zero-dust ERC-7984 settlement (`cWBNB` / `cUSDCMock`), and selective compliance disclosure.

### 60-Second Judge Quickstart (Zero Wallet Required)

| Step | Action | Time | What You Verify |
| --- | --- | :---: | --- |
| **1. CLI Live Audit** | Run `npm run verify:live` from repo root | ~15 s | Live Chain-97 bytecode (`K=32`, 60s), Batches `#3/#5/#7/#9/#11`, `484 B` constant calldata, `BNB_ACL_HOST` ACL, `cUSDCMock` wrapper registry, Sourcify 5/5, Zama Relayer v2, and Goldsky pipeline |
| **2. Live Browser FHE** | Open [callbook.sidecoo.com](https://callbook.sidecoo.com) → click **Encrypt Sample Order Live** | ~5 s | Real `@zama-fhe/sdk` browser WASM worker encrypts `(euint64 q, euint8 L)` with zero wallet — inspect actual handles, proof size, encrypt ms, and `484 B` (`0 B delta`) calldata |
| **3. Live KMS & ACL** | Click **Re-Verify Live KMS Public Decryption** & **Query Live `BNB_ACL_HOST`** | ~15 s | Confirms `EXACT 6/6 MATCH` against Zama Relayer v2 (with automatic 6-minute coprocessor-lag retry) and `persistAllowed` (`owner=true`, `auditor=true`, `stranger=false`) |
| **4. Optional MetaMask Trade** | Switch to **Trading Desk** → click **1-Click Prepare Trading Desk** → submit Buy/Sell | ~2 min | Real Chain-97 encrypted order crossed against disclosed demo MM (`L15–L17`), settled by 24/7 keeper, and decrypted via 0-gas EIP-712 `userDecrypt` |

### What Stays Encrypted vs. Who Can Decrypt

| Field | Visible On-Chain (Public) | Encrypted (FHE Ciphertext) | Who Can Decrypt |
| --- | --- | --- | --- |
| **Order size (`q`) & limit level (`L`)** | Opaque `bytes32` handles (`484 B` constant calldata) | `euint64 q`, `euint8 L` sealed in browser WASM | Order owner + up to 3 `disclose()` viewers (EIP-712 `userDecrypt`) |
| **32-level book depth (`DL_k`, `SL_k`)** | Never revealed | Contract-only FHE ciphertexts permanently | **Nobody** (not owners, auditors, or keepers) |
| **Escrow, fills, payments & refunds** | Fixed 2 ERC-7984 encrypted transfers per settled order | `euint64` receipt handles | Owner, per-order `disclose()` viewers, or revocable `IACL` auditor |
| **Batch clearing outcome** | Fixed 6-field tuple (`ok, k*, T, buyersRationed, A_p, A_lvl`) | Masked to `0` if batch fails (`<3` quorum or `T=0`) | Publicly verifiable via Zama KMS `FHE.checkSignatures()` |
| **L1 settlement metadata** | Wallet address, buy/sell side, timestamp, `0.0001 BNB` fee | Not hidden (public EVM settlement envelope) | Public on BscScan |

---

## Live BSC Testnet (Chain 97) Verification Receipts

All 7 live scenarios below executed against our immutable, Sourcify-verified `TwoSidedMarket` (`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`), official `cUSDCMock` (`0xbD87...9e78`, verified `true` on `ConfidentialTokenWrappersRegistry`), Zama Relayer v2 (`https://relayer.testnet.zama.org/v2/public-decrypt`), `BNB_ACL_HOST` (`0x9Adac873...ac36`), and live `BNB_KMS_VERIFIER` (`0x1F7C...cdcB`, threshold `7`, `FHE.checkSignatures()`). Full machine-readable transcripts: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json), [`docs/live-demo-mm-proof-chain97.json`](docs/live-demo-mm-proof-chain97.json), and [`docs/live-v3-proofs-chain97.json`](docs/live-v3-proofs-chain97.json).

> **Honest Order Attribution (Chain 97, `nOrders = 41` as of 2026-12-23)**: `40` orders were submitted by 6 explicitly disclosed, side-separated testnet demo wallets (3 buyers, 3 sellers; including 2 pre-run orders in Batch `#2`, 15 orders in Scenarios A–C, 5 event-triggered demo MM backfill orders in Batch `#9`, and 18 multi-tick scalability stress-test orders in Batch `#11`). `1` order (`#17`, Batch `#9`) was submitted by a fresh test wallet we operate (`0x120F...0443`), strictly outside the 6 disclosed demo-MM wallets, to verify single-order live settlement. Note: `latestSettled` is the **price-anchor batch** (updated only when matched volume `>= minAnchorVolume = 10,000` lots to resist dust ladder drift); settled verification batches (`#3`, `#5`, `#9`, `#11`) have `info(batch).state == 5 (SETTLED)` and non-zero `result(batch)`.

### Live MetaMask End-to-End Trade (~2 min)

- Grab free Chain 97 tBNB (`>= 0.005 tBNB` for buys; `>= 0.02 tBNB` for `depositAndWrap` sells) from [Official BNB Chain Faucet](https://www.bnbchain.org/en/testnet-faucet) or [QuickNode Faucet](https://faucet.quicknode.com/binance-smart-chain/bnb-testnet).
- Switch to **Trading Desk** (FHE Worker already preloaded in background), connect MetaMask/Rabby, click **1-Click Prepare Trading Desk** (automatically loads market, approves missing ERC-7984 operators, mints/wraps quote tokens, and binds the preloaded FHE worker).
- Submit **Buy `>= L16`** (default `L19 = $609`) or **Sell `<= L16`** (default `L15 = $597`) to cross our live disclosed demo MM (`L15–L17`); within 60s + 6 `clearStep`s the 24/7 autonomous keeper settles and claims your order so you can run **Inspect & Decrypt** (0-gas EIP-712 `userDecrypt` with automatic 6-minute coprocessor-lag retry and fail-fast ACL protection) or test **Revocable Auditor Delegation** directly against `BNB_ACL_HOST`.

| Live Scenario (Chain 97) | Batch | Outcome | Clearing / Proof Details | Key Live BscScan Tx |
| --- | :---: | --- | --- | --- |
| **A — Matched Uniform Clearing + Price Improvement** | `#3` | `SETTLED` | `k* = 17` (`$603/BNB`), `T = 370 lots`, 6 orders claimed in 1 tx (`2` ERC-7984 transfers per settled order) | [settle](https://testnet.bscscan.com/tx/0x7262cbc8ad2f5b26a12263c8326612f900fe852a322988ddc43e83c09d7b7c54) · [claim(6)](https://testnet.bscscan.com/tx/0x86b9d12387f7d53a727c2dcc813a42c76b31d7811109f453485de07931be4558) |
| **B — Marginal-Tier Pro-Rata Rationing (Zero Dust)** | `#5` | `SETTLED` | `k* = 18` (`$606/BNB`), `T = 289 / 447 lots` (`buyersRationed = true`, `priority = 0`), claimed in 3 HCU-safe chunks (`[10,12,13]`, `[8,9]`, `[11]`) | [settle](https://testnet.bscscan.com/tx/0xf02b17ab8b5207238fa77772e6a1a78981a2c17e36beb2f2f2a7a79c880003c3) · [claim](https://testnet.bscscan.com/tx/0x89499e94694d09125b42f6d078561b1eb7cb45feba5c7b1e9abc5326ed79a437) |
| **C — Sub-Quorum 0-HCU Fast-Cancel** | `#7` | `REFUNDING` | `2 bids / 1 ask < 3` quorum → single `clearStep()` fast-cancel (`0 HCU`) + 3 full principal refunds (`1` ERC-7984 transfer per refund) | [clearStep](https://testnet.bscscan.com/tx/0x2072bf9c6a954716927cc4c76cd983f480162d04bf80df2cbc4cf09151d8eac7) · [refund #14](https://testnet.bscscan.com/tx/0x301cf4c7a66a45d921f95787c0f284ae219d15b278412a9185c57829f8970d70) |
| **D — Selective Disclosure (`disclose()` + ACL + `userDecrypt`)** | `#3` (Order `#5`) | `ACL VERIFIED` | `BNB_ACL_HOST.persistAllowed(fillHandle, ...)`: `owner = true`, `auditor = true`, `stranger = false`; owner (`9.3 s`) & auditor (`7.7 s`) decrypted identical 8 handles (**+$9/BNB = +1.47% price improvement**, `900` raw cUSDC saved); stranger rejected by `@zama-fhe/sdk` on-chain ACL pre-check (`NotEntitledError`) | [disclose](https://testnet.bscscan.com/tx/0x460373270cc4c3aa5406fedd6711461ce6798b48ad86b8d3547f2c38e77644dc) |
| **E — Instant-Counterparty Demo MM + 1 External Order** | `#9` (Order `#17`) | `SETTLED` | Single external BUY (`50 lots @ L19 $609`) triggered event-based backfill (`+2 buys, +3 sells`) inside the 60s window → settled at `k* = 16` (`$600/BNB`, `T = 170`) by `101.9 MB` RSS keeper; external wallet `userDecrypt` recovered `fill = 50`, `payment = 30,000`, `refund = 450` (**+$9/BNB = +1.48%**) | [ext order](https://testnet.bscscan.com/tx/0xd96343399fa7ca21e96d42be3770875b1458e4c8f6c06c446869009cd802a125) · [settle](https://testnet.bscscan.com/tx/0x2fdd7a3cb7c5dfb3f5665c503b10cf1bdc16cd031da04bd39ce2911782db5165) |
| **F — 18-Order Multi-Tick Multi-Chunk Scalability Stress Test** | `#11` (`#23–#40`) | `SETTLED` | **18 encrypted orders** (9 bids L17–L19, 9 asks L15–L17 across 6 disclosed demo wallets; **identical 484-byte calldata** on every order) → autonomous `90.4 MB` RSS keeper ran **O(1) 6 `clearStep`s** + KMS `settle()` (`k* = 17 $603`, `T = 220`, `A_p = 165`, `A_lvl = 285`) + **7 HCU-safe multi-chunk `claim()` txs** (`[6, 3]` full sells + `[2, 2, 2, 2, 1]` rationed buys) | [settle](https://testnet.bscscan.com/tx/0xc94acaea8e0317dae4758dc8e6741ce1f64d5a54781a7ea979832873e28fad5a) · [claim(6)](https://testnet.bscscan.com/tx/0xb9ac0ab57e68f8c8f3fdf5b9c6595e36f272ae14a28e9e014fb9b0f844c8a289) · [claim(2)](https://testnet.bscscan.com/tx/0x41de568b6a2926281f57949018ba194112fcf49d3ee309318769f496b0ad07ee) |
| **G — Revocable Time-Bounded `IACL` Delegation Lifecycle** | `BNB_ACL_HOST` | `GRANT + REVOKE` | Direct call to `BNB_ACL_HOST.delegateForUserDecryption(auditor, cUSDCMock, +24h)` verified `isHandleDelegatedForUserDecryption == true` (`expiry = 1798126465`), then `revokeDelegationForUserDecryption()` reset `expiry = 0` and `isHandleDelegated == false` (Goldsky `zama.decrypted_transfers` compatible) | [delegate](https://testnet.bscscan.com/tx/0xe905c6146cbc35e211f260e6daa0c3bb2b4e58bf245b17cfeae8191f4eed7126) · [revoke](https://testnet.bscscan.com/tx/0x552d63194271d8edee97432b727c650612752d8662afb541123885ec7296884d) |

### Side-by-Side Live Privacy Proof (Order `#5`, Batch `#3`)

| Field | Public On-Chain Ciphertext Handle (BscScan) | Owner EIP-712 `userDecrypt` (`9,281 ms`) | Disclosed Auditor `userDecrypt` (`7,687 ms`) | Unauthorized Stranger (`0x10C2...D9FA`) |
| --- | --- | --- | --- | --- |
| `limit` (`euint8`) | `0x30d9aea3...00610200` | `L20` (`$612/BNB`) | `L20` (`$612/BNB`) | `NotEntitledError` (`persistAllowed = false`) |
| `requested` / `q` (`euint64`) | `0x8fb14d37...00610500` | `100 lots` (`0.0001 BNB`) | `100 lots` | `NotEntitledError` (`persistAllowed = false`) |
| `escrow` (`euint64`) | `0x6309943d...00610500` | `61,200 raw cUSDC` | `61,200 raw cUSDC` | `NotEntitledError` (`persistAllowed = false`) |
| `fill` (`euint64`) | `0x08d99316...00610500` | `100 lots` (100% filled) | `100 lots` | `NotEntitledError` (`persistAllowed = false`) |
| `payment` (`euint64`) | `0x9404a429...00610500` | `60,300 raw cUSDC` (`$603/BNB`) | `60,300 raw cUSDC` | `NotEntitledError` (`persistAllowed = false`) |
| `refund` (`euint64`) | `0xbe2564e6...00610500` | **`900 raw cUSDC` (+$9/BNB, +1.47%)** | **`900 raw cUSDC`** | `NotEntitledError` (`persistAllowed = false`) |

---

## Why Confidential Batch Auctions on BSC (Real Mainnet Data)

Instead of relying on generic MEV slogans, we measured 72 hours of live BSC Mainnet activity (`blocks 139,445,529 -> 140,021,132`, 36,989 token launches and ~990,000 swaps across Flap, four.meme, and graduated PancakeSwap V2 pools):

| Phenomenon (BSC Mainnet Empirical Measurement) | Observed Scale | Design Implication |
| --- | --- | --- |
| **Launch & order-flow sniping** (72h) | Flap (27,622 tokens): **9.3%** had external non-creator buys in block 0, **19.7%** within 3 blocks; block-0 external buyers realized **+60.1 BNB** (+102.3 BNB for blocks 0–2, lower bound). four.meme (9,367 tokens): 2.4% block-0 / 3.6% 3-block (+25.5 BNB, concentrated in 1 token). | Public order intent and intra-block priority extraction are real and persistent on BSC. |
| **Multi-wallet fragmentation** (72h) | Single-tx multi-wallet bundling was 0–0.02%, whereas **10.9%** of Flap block-0 external buyers shared a common funder (234 clusters) and **8.3%** of sniped Flap launches had a creator-funded buyer. | Defenses cannot rely on blocking multi-call transactions; uniform-price encrypted batches neutralize ordering advantage across wallets. |
| **Classic DEX sandwiches** (trailing 24h) | Strict same-sender / private-router detection found only **8 valid sandwiches** (**$394** total victim loss across 364,191 Flap curve swaps, 35,948 four.meme curve swaps, and 589,803 PancakeSwap V2 swaps; +20 weak-heuristic matches), because most BSC retail flow uses private RPCs. | **Honest framing**: classic sandwiches are small on BSC today. Our primary value is hiding order intent (size and limit price) inside each batch so latecomers cannot observe the book and trade against visible demand; intra-batch sandwich immunity follows automatically from uniform clearing. |

---

## Architecture & Production Parameters

| Component | Path | Responsibility |
| --- | --- | --- |
| **Two-Sided Batch Engine** | `contracts/src/TwoSidedMarket.sol`, `CallbookBook.sol`, `Clearing.sol`, `Orders.sol` | 60s rolling batches, 32-level moving ladder (0.5%/tick), 5-bit encrypted price mux, 6-step bounded FHE clearing, KMS signature settlement, cumulative-floor exact allocation, shortfall debt retry, viewer ACL (`disclose`), 1-hour permissionless `abort()`. |
| **Immutable Factory** | `contracts/src/MarketFactory.sol` | Admin-free, non-upgradeable EIP-1167 clone factory (`K = 32`, `deadline = 3600s`, `minAnchorVolume = 10,000` lots). |
| **Confidential WBNB (`cWBNB`)** | `contracts/src/ConfidentialWBNB.sol` | Unmodified OpenZeppelin `ERC7984ERC20Wrapper` v0.5.3 + `ZamaMultiChainConfig` over 18-decimal WBNB (`decimals = 6`, `rate = 10^12`), plus `depositAndWrap(to)` for single-tx native BNB wrapping. |
| **Deployment Script** | `contracts/script/DeployExchange.s.sol` | Deploys `ConfidentialWBNB`, `MarketFactory`, and `cWBNB/cUSDCMock` market with post-deploy invariant checks. |
| **Autonomous Keeper** | `keeper/` | Lightweight TypeScript state machine (`roll` / `clearStep` / Relayer v2 `/v2/public-decrypt` + dynamic `KMSVerifier.getCurrentKmsContextId()` + `settle` / `claim` / `claimRefund` / `abort` / `withdraw`) with `HCUBlockLimitExceeded` (`0xad251174`) deferral, atomic `svc-state-v1` heartbeat, and hard **128 MB** Docker memory cap (`101.9 MB` live RSS measured). |
| **Instant-Counterparty Demo MM** | `scripts/demo-mm/counterparty-bot.ts`, `deploy/oracle-docker-compose.yml` | Separate testnet-only container (isolated from 128 MB keeper memory) caching pre-encrypted counterparties across 6 side-separated demo wallets with per-wallet fuel & `isOperator` health checks; watches for external orders and backfills inside the 60s window so single external test orders settle cleanly. |
| **Web Terminal** | `apps/web/` | Static React + Vite + Viem frontend deployed at [callbook.sidecoo.com](https://callbook.sidecoo.com) with zero-wallet **Live Chain-97 Proofs** (live browser KMS public re-verification + `BNB_ACL_HOST` audit), offline 24-batch deterministic replay, live BSC Testnet mode with `@zama-fhe/sdk` v3.9.2 browser encryption & EIP-712 `userDecrypt` (`1-day permitTTL`, IndexedDB 24h key cache, Sepolia RPC failover, EIP-6963 discovery, strict CSP + COOP/COEP headers), Order-Watching Lab, and zero-backend `/skill.md` + `/llms.txt` disclosure workflow. |

### Institutional Compliance Pack (Security × Privacy × Compliance Together)

- **Dual-Path Zama ACL**:
  1. **Per-order immutable disclosure** (`TwoSidedMarket.disclose(orderId, viewer)`): isolates a single order's 8 receipt handles to up to 3 viewers (verified in Scenario D).
  2. **Contract-scoped, time-bounded, revocable delegation** (`BNB_ACL_HOST.delegateForUserDecryption()` / `revokeDelegationForUserDecryption()`): lets institutional desks grant zero-fund compliance keys temporary access revocable on-chain at any instant (verified in Scenario G + interactive UI panel).
- **Goldsky Institutional Sub-Ledger (`goldsky/pipeline.yaml`)**: Deployment-ready Goldsky Turbo Pipeline (`zama.decrypted_transfers` v1.0.0, `chain_id: 97`, `start_at: 149224316`) streaming decrypted `cUSDCMock` & `cWBNB` settlements into PostgreSQL or HMAC-signed SIEM webhooks (no hosted stream left running on testnet; see [`goldsky/README.md`](goldsky/README.md)).
- **On-Chain Wrapper Registry Verification**: Queries Zama's `ConfidentialTokenWrappersRegistry` (`0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`) live (`cUSDCMock = true`; `cWBNB` honestly labeled as self-deployed unmodified OZ v0.5.3 wrapper pending mainnet registration).
- **Full Zama Integration Map**: See [`docs/ZAMA_INTEGRATION.md`](docs/ZAMA_INTEGRATION.md).

### BNB Chain Privacy Whitepaper — 5 Exposure Surfaces Alignment

| Exposure Surface ("Public Settlement, Private Books") | Callbook Exchange Control | Honest Boundary |
| --- | --- | --- |
| **1. Identity** | Permissionless wallet entry (no on-chain KYC); optional Binance Wallet `.ai` Agent ID tagging (`sidecoo.ai` #8 / Pioneer #3) stays strictly client-local | `msg.sender` addresses and RPC IP metadata remain visible on L1 |
| **2. Balances** | Resting `cUSDCMock` / `cWBNB` balances remain ERC-7984 `euint64` ciphertexts; fixed 2 encrypted transfers per settled order | Initial `wrap()` and final `finalizeUnwrap()` ERC-20 amounts are public |
| **3. Selective Disclosure** | Dual-path `disclose()` (single-order immutable) + `IACL.delegateForUserDecryption()` (time-bounded, revocable, Goldsky-ready) | `IACL` delegation spans all handles on that token contract until expiry/revocation |
| **4. Transaction Graph** | Identical **484-byte** calldata across arbitrary quantities & limit ticks (Live Forensic Diff), O(1) 6-step clearing regardless of order count | Side (`submitBuy`/`submitSell`) and per-side order counts are public |
| **5. Intent & Execution** | All `(q, L)` inputs and all 32 per-level demand/supply buckets (`DL_k`, `SL_k`) remain permanently encrypted contract-only ciphertexts | Fixed 6-field aggregate clearing tuple decrypts after phase 4 via KMS threshold proof |

### Academic Foundations & Peer Architecture Comparison

| Execution Architecture | Price Discovery | Orderbook Confidentiality | Trust & Liveness | Academic / Security Basis |
| --- | --- | --- | --- | --- |
| **Callbook Exchange** *(Two-Sided FHE Price-Ladder Batch Auction)* | Endogenous uniform clearing price `p*` maximizing encrypted volume across 32 ticks (`0.5%/tick`) with measurable price improvement | All 32 per-level buckets (`DL_k`, `SL_k`) remain contract-only ciphertexts permanently; only 6 aggregate fields decrypt | Zero admin, zero owner, non-upgradeable, zero oracle; 0-HCU sub-quorum fast-cancel + 1h permissionless `abort()` | Implements Budish-Cramton-Shim (*QJE* 2015) FBA with FHE shielding against ACM EC '25 plaintext batch MEV |
| **Plaintext Batch Auctions** *(unencrypted batch / CoW)* | Endogenous uniform price, but all order sizes & limits are visible before clearing | None during submission window; block builders observe demand curve before inclusion | No FHE overhead, but vulnerable to builder selective inclusion/exclusion | **Zhang et al. (ACM EC '25 Best DeFi Paper Award)** proves plaintext batch auctions still admit polynomial-time builder MEV |
| **Per-Tick Publicly Decrypted Batch Auctions** | Uniform clearing computed in plaintext after decrypting every tick bucket's aggregate buy/sell volume | **Cryptographic downgrade**: decrypting every tick bucket exposes exact price & size of any single-order (sparse) tick | Leaks full orderbook histogram every batch | Violates **Arote, Saiz & Kiffer (`arXiv:2610.12535`)** Matching-phase confidentiality |
| **Oracle-Fixed Dark Pools** | **None** — execution price is locked to an external oracle feed (e.g. Chainlink); cannot discover endogenous prices | Can hide side via pre-funded vaults, but relies on external oracle liveness, admin/owner role, and single LP treasury | External oracle & owner trust assumptions | Contrasts with endogenous FBA price discovery (Budish et al. *QJE* 2015; Canidio & Fritsch `arXiv:2307.02074`) |
| **Off-Chain MPC Dark Pools** *(e.g. Renegade)* | Continuous midpoint matching via 2-party MPC off-chain | MPC-with-abort enables probing attacks; Base mainnet empirical study found **88% of flow routed through plaintext relayers** | Relayer centralization + zero-balance griefing stalls | **Arote, Saiz, Saguillo & Kiffer (`arXiv:2609.27100`)** — Callbook eliminates MPC-with-abort, plaintext relayers, and zero-balance griefing (`r.q = 0`) |

**Peer-Reviewed Citations**:
- Budish, E., Cramton, P., & Shim, J. (2015). *"The High-Frequency Trading Arms Race: Frequent Batch Auctions as a Market Design Response"*, **Quarterly Journal of Economics (QJE)**, 130(4), 1547–1621.
- Zhang, M., Li, Y., Sun, X., Chen, E., & Chen, X. (2025). *"Maximal Extractable Value in Batch Auctions"*, **ACM EC '25 (Best DeFi Paper Award — Theory Track)**.
- Arote, P., Saiz, A., Saguillo, O., & Kiffer, L. (2026). *"Cryptographic Security Is Not Enough: Privacy Gaps in the Renegade Decentralized Dark Pool"*, **`arXiv:2609.27100`**.
- Arote, P., Saiz, A., & Kiffer, L. (2026). *"SoK: Privacy-Preserving Order Matching"*, **`arXiv:2610.12535`**.
- Polychroniadou, A., Chan, T.-H. H., & Agrawal, A. (2025). *"Indifferential Privacy: A New Paradigm and Its Applications to Optimal Matching in Dark Pool Auctions"*, **`arXiv:2502.13415`** *(Callbook empirically answers FHE compute-bottleneck concerns by proving `<= 14.71M HCU / <= 3.68M depth` live on Chain 97)*.

### Key Protocol Parameters (Enforced On-Chain)

- **Ladder**: `K = 32` strictly increasing integer price levels, nominal 0.5%/tick around `latestSettled` clearing price (`1 raw cWBNB = 10^-6 BNB = 1 lot`, `1 raw cUSDCMock = 10^-6 USDC`, so `p_k` equals integer USD/BNB).
- **Batch window**: `60` seconds (`block.timestamp`), automatic rollover on next interaction.
- **Minimum liquidity quorum**: `>= 3` **funded** orders on each side (evaluated in FHE; silent zero-transfers cannot fake quorum).
- **HCU safety envelope**: All transactions strictly `<= 15,000,000 HCU` and `<= 4,000,000 depth` (well below chain 97's 20M / 5M caps). Full-side batch `claim()` capped at **6 orders** (`12.82M HCU`), rationed-side capped at **2 orders** (`14.11M HCU`).
- **Liveness / timeout recovery**: `3,600` seconds (1 hour) after `closeAt`; anyone can call `abort()` from `OPEN`, `CLEARING`, or `DECRYPTING` for 100% principal refund.
- **Governance**: Zero admin, zero owner, zero upgradeability, zero pause switch.
- **Multi-chain config**: `ZamaMultiChainConfig` (`confidentialProtocolId()` = `10001` on BSC Testnet 97, `1` on BSC Mainnet 56).

---

## Chains & Contract Addresses

### BSC Testnet (Chain ID: 97 — Live Deployment, Block `149,224,316`)

Deployed via `contracts/script/DeployExchange.s.sol` from `0xDb3908dc34a6922300076C40511F9321aB883D57` on BSC Testnet (Chain ID 97, Zama protocol ID `10001`).

| Contract | Address | Explorer & Tx | Sourcify Status |
| --- | --- | --- | --- |
| **`TwoSidedMarket` (`cWBNB/cUSDCMock`)** | `0xD0D4DEa970Ff4a908A964d094aCf84D79840301E` | [Address](https://testnet.bscscan.com/address/0xD0D4DEa970Ff4a908A964d094aCf84D79840301E) · [Tx](https://testnet.bscscan.com/tx/0x661d8c79c0408ff795598244272ed2181092a1a78458c99da086536de720b856) | Live EIP-1167 clone of verified implementation `0x2203...6164` (`K=32`, `initialCenter=600`, `deadline=3600s`, `minAnchorVolume=10000`) |
| **`ConfidentialWBNB` (`cWBNB`)** | `0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4` | [Address](https://testnet.bscscan.com/address/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4) · [Tx](https://testnet.bscscan.com/tx/0x5685f8ebe2483cdb3cc6cf829577ace6227e415f8f557f2d29b95f65d77fafa7) | Verified on [Sourcify](https://repo.sourcify.dev/97/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4) (`exact_match`) |
| **`MarketFactory`** | `0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c` | [Address](https://testnet.bscscan.com/address/0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c) · [Tx](https://testnet.bscscan.com/tx/0x0f3778b17ba0c9d05fb9f6cfaacbc1a4bd656074ea81e4d6081d9eb6f65f3250) | Verified on [Sourcify](https://repo.sourcify.dev/97/0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c) (`match`) |
| **`TwoSidedMarket` (Implementation)** | `0x220384A170F31625e7f71b04F8514F1bE5386164` | [Address](https://testnet.bscscan.com/address/0x220384A170F31625e7f71b04F8514F1bE5386164) · [Tx](https://testnet.bscscan.com/tx/0x0f3778b17ba0c9d05fb9f6cfaacbc1a4bd656074ea81e4d6081d9eb6f65f3250) | Verified on [Sourcify](https://repo.sourcify.dev/97/0x220384A170F31625e7f71b04F8514F1bE5386164) (`match`) |
| **`Clearing` (Library)** | `0x4A8535B6B889F232a15049FE550B79c085032494` | [Address](https://testnet.bscscan.com/address/0x4A8535B6B889F232a15049FE550B79c085032494) · [Tx](https://testnet.bscscan.com/tx/0x8973d4fde5ed975c5cab1ad0678d2f782f87c737f8f1f7616048193ff4f4b8d4) | Verified on [Sourcify](https://repo.sourcify.dev/97/0x4A8535B6B889F232a15049FE550B79c085032494) (`exact_match`) |
| **`Orders` (Library)** | `0x2F5E5eC0241a5269a1DAA32423005858BE58d912` | [Address](https://testnet.bscscan.com/address/0x2F5E5eC0241a5269a1DAA32423005858BE58d912) · [Tx](https://testnet.bscscan.com/tx/0x20266d9ec9d3a686ab3a501eaa6cc7c6e53884b3baa1ceb186b80eeabb73c562) | Verified on [Sourcify](https://repo.sourcify.dev/97/0x2F5E5eC0241a5269a1DAA32423005858BE58d912) (`exact_match`) |

#### BSC Testnet Protocol Dependencies (Chain ID: 97)

| Contract | Address | Explorer | Status |
| --- | --- | --- | --- |
| Official WBNB | `0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd` | [BscScan Testnet](https://testnet.bscscan.com/address/0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd) | Live (`cWBNB.underlying()`) |
| Zama Official `cUSDCMock` | `0xbD875FBC6048461f703691793049Da082CeF9e78` | [BscScan Testnet](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) | Live (`market.quote()`) |
| Zama Official `USDCMock` | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | [BscScan Testnet](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) | Live |
| Zama `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | [BscScan Testnet](https://testnet.bscscan.com/address/0x9Adac873Ae2f737AF011f0778305Cff0B220ac36) | Live |
| Zama `BNB_FHEVM_EXECUTOR` | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | [BscScan Testnet](https://testnet.bscscan.com/address/0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08) | Live |
| Zama `BNB_KMS_VERIFIER` | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | [BscScan Testnet](https://testnet.bscscan.com/address/0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB) | Live |
| Zama `BNB_HCU_LIMIT` | `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E` | [BscScan Testnet](https://testnet.bscscan.com/address/0x7bDfa66E82659de3e47C6bc69E97B82f7142441E) | Live (20M HCU / 5M depth verified) |
| Zama `ConfidentialTokenWrappersRegistry` | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | [BscScan Testnet](https://testnet.bscscan.com/address/0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43) | Live (`cUSDCMock = true`; `cWBNB = false` self-deployed OZ v0.5.3) |

### BSC Mainnet (Chain ID: 56)

Not deployed. See [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md) for verified properties vs. external Zama mainnet prerequisites.

---

## What Is Confidential & Who Can See What

Full selective visibility matrix: [`visibility.json`](visibility.json) and [`THREAT-MODEL.md`](THREAT-MODEL.md).

- **Encrypted (`euint64` / `euint8`)**: Individual order quantity (`q`), limit price level (`L`), requested notional (`need`), actual escrow (`t`), individual fills (`x_i`), quote payments, refunds, and shortfall debts. Decryptable **only** by the order owner and up to 3 viewers explicitly authorized via `disclose(orderId, viewer)`.
- **Contract-only encrypted**: Per-level cumulative demand (`DL_k`), cumulative supply (`SL_k`), funded order counters, and prefix snapshots. Neither owners, viewers, nor keepers can decrypt them.
- **Public after clearing**: Only a fixed 6-field tuple (`ok`, `k*`, `T`, `buyersRationed`, `A_p`, `A_lvl`) verified by `FHE.checkSignatures()`. Failed batches (`< 3` funded orders per side or `T = 0`) mask all numeric fields to `0` and publish only `ok = false`.
- **Public by design (not hidden)**: Wallet addresses, submission timestamps, buy/sell direction, per-side order counts, 0.0001 BNB order fee, `ladderId`, `disclose()` viewer addresses, and ERC-20 wrap/unwrap amounts.

---

## Reproducible Build & Verification

### Prerequisites

- Foundry (`forge` 1.8.6+, Solidity 0.8.27, Cancun)
- Node.js 22+ / 24+ and npm
- Optional: Slither 0.11.6 for static analysis

### 1. Contracts (Unit, 24-Batch Conservation, Fuzz, Invariants I1–I13, HCU)

```sh
cd contracts
npm install --legacy-peer-deps
forge test -vv
```

Targeted suites:

```sh
forge test --match-contract ContinuousBatchesTest -vv   # 24 consecutive two-sided batches (0 dust)
forge test --match-contract HcuTest -vv                 # HCU / depth / gas table (all <= 15M / 4M)
forge test --match-contract InvariantTest -vv           # Stateful I1-I13 invariants
forge test --match-contract WrapperTest -vv             # OZ ERC7984ERC20Wrapper + ghost-bid defense
```

### 2. Mutation Testing (5 Substantive Mutants)

```powershell
cd contracts
powershell -NoProfile -ExecutionPolicy Bypass -File script/mutation.ps1
```

Verifies that breaking lot conservation (I1), clearing index `k*` (I5), marginal denominator (I1/I2), `q > 0` funding check (I4/I9), or actual-escrow refunding (I3/I4) is caught immediately, then restores all sources byte-for-byte.

### 3. BSC Testnet (Chain 97) Fork Integration & Deploy Dry-Run

```sh
cd contracts
export BNB_SMART_CHAIN_TESTNET_RPC_URL="https://bsc-testnet-rpc.publicnode.com"
forge test --match-contract ForkTest -vv
forge script script/DeployExchange.s.sol:DeployExchange --rpc-url "$BNB_SMART_CHAIN_TESTNET_RPC_URL" -vv
```

*(Read-only fork dry-run; never broadcasts without `--broadcast` and a funded key.)*

### 4. Static Analysis (`Slither` + `fhevm-lint`) & CI

```sh
cd contracts
npm run lint:fhevm                                                                          # 12-rule fhEVM static security check (0 errors)
slither . --filter-paths "node_modules|test/|script/" --exclude-dependencies --checklist    # Slither 0.11.6 (0 Critical, 0 High)
```

Automated CI runs Foundry + `fhevm-lint` + Keeper + Web Vitest/build on every push in [`.github/workflows/ci.yml`](.github/workflows/ci.yml). See [`docs/STATIC-ANALYSIS.md`](docs/STATIC-ANALYSIS.md) (Slither 0.11.6: 0 Critical, 0 High; `fhevm-lint.mjs`: 0 errors; upstream `fhevm-lint v1.0.0` 3 benign false positives fully documented).

### 5. Autonomous Keeper Service (`keeper/`)

```sh
cd keeper
npm install
npm run typecheck
npm test          # 7 tests: Relayer v2 async polling & proof assembly, 65-batch abort, 0xad251174 deferral, race-fallback & memory
npm run sim       # Deterministic simulation dry-run (100.6 MB RSS < 128 MB cap; 101.9 MB measured live on Chain 97)
```

Live keeper environment variables (values not committed): `CHAIN_ID`, `RPC_URL`, `MARKET_ADDRESS`, `PRIVATE_KEY`, `RELAYER_URL`, `POLL_INTERVAL_MS`, `WITHDRAW_THRESHOLD_WEI`, optional `PAYOUT_ADDRESS`, optional `STATE_FILE` (`svc-state-v1` atomic health heartbeat). Docker Compose enforces `mem_limit: 128m`.

### 6. Web Terminal (`apps/web/`)

```sh
cd apps/web
npm install
npm run typecheck
npm test                           # 23 Vitest suites (conservation, HCU, ABI parity, Chain-97 proofs & Batch #11 18-order / IACL / WrapperRegistry / Goldsky / 5 Exposure Surfaces / CSP / visibility.json parity)
npm run build                      # Produces dist/ + copies @zama-fhe/sdk encrypt.worker.js (all files strictly < 25 MiB)
python scripts/e2e_csp_verify.py   # Real headless Chromium E2E under exact public/_headers CSP + COOP/COEP (live S3 key fetch, TFHE encrypt, live KMS re-verify, 0 CSP errors)
npm run dev                        # Local dev server with COOP: same-origin + COEP: credentialless + strict CSP headers
```

### Live BSC Testnet (Chain 97) End-to-End Workflow

1. **Zero-wallet live verification (`https://callbook.sidecoo.com` — default `Live Chain-97 Proofs` tab)**: No wallet or key download required. Click **Re-Verify Live KMS Public Decryption** on Batch `#3`, `#5`, or `#9` to call Zama Relayer v2 live in your browser and compare all 6 fields against on-chain `result(batchId)`, click **Refresh Live Chain 97 Counters** (counts on-chain `receipt(i).owner` directly against the 6 disclosed demo wallets), or click **Query Live `BNB_ACL_HOST`** (with any custom address) to verify selective disclosure ACL state directly on Chain 97.
2. **Browser trading & `userDecrypt` (`Trading Desk` — defaults to `BSC Testnet (Chain 97)`)**: Connect an EIP-6963 / EIP-1193 wallet on chain 97 (auto-resets FHE session on `accountsChanged`/`chainChanged`), wrap `cUSDCMock` (sequential receipt confirmation) / `depositAndWrap()` tBNB, approve `setOperator()` with selectable expiry (`24h` / `7d` / `30d`, or `Revoke`), initialize `@zama-fhe/sdk` v3.9.2 (with 24h IndexedDB key cache and Sepolia RPC failover), submit encrypted `(euint64 q, euint8 L)` orders (auto-refreshes live batch state right before broadcast), and click **Unlock Balances** / **Inspect & Decrypt** via EIP-712 `userDecrypt` (`1-day permitTTL`, one-click **Forget Permits**). Until `@zama-fhe/sdk` finishes live initialization, submission stays strictly fail-closed disabled.
3. **CLI / headless & agent path**: Read [`/skill.md`](apps/web/public/skill.md) / [`/llms.txt`](apps/web/public/llms.txt) or reproduce Scenario E directly with [`scripts/live-batches/run-external-mm-test.ts`](scripts/live-batches/run-external-mm-test.ts) and [`deploy/oracle-docker-compose.yml`](deploy/oracle-docker-compose.yml).

---

## Verification Evidence Index

All measured outputs are indexed in [`evidence.json`](evidence.json):
- [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json) — Live Chain 97 Scenarios A–D (Relayer v2 KMS settlements `#3` & `#5`, 0-HCU fast-cancel `#7`, `disclose()` + `BNB_ACL_HOST` + live EIP-712 `userDecrypt` on Order `#5`)
- [`docs/live-demo-mm-proof-chain97.json`](docs/live-demo-mm-proof-chain97.json) — Live Chain 97 Batch `#9` single external order (`#17`) settled via event-triggered Demo MM + `101.9 MB` RSS keeper + external EIP-712 `userDecrypt`
- [`docs/live-v3-proofs-chain97.json`](docs/live-v3-proofs-chain97.json) — Live Chain 97 Scenario F (Batch `#11` 18-order multi-tick multi-chunk stress test settled autonomously at `90.4 MB` RSS in O(1) 6 `clearStep`s + 7 HCU-safe claim chunks) & Scenario G (revocable `BNB_ACL_HOST` delegation + revocation lifecycle)
- [`docs/ZAMA_INTEGRATION.md`](docs/ZAMA_INTEGRATION.md) — Single-page Zama Protocol full-stack integration map
- [`goldsky/pipeline.yaml`](goldsky/pipeline.yaml) & [`goldsky/README.md`](goldsky/README.md) — Deployment-ready Goldsky Turbo Pipeline (`zama.decrypted_transfers` v1.0.0, `chain_id: 97`)
- [`docs/CONTINUOUS-20-BATCHES.md`](docs/CONTINUOUS-20-BATCHES.md) — 24 consecutive two-sided FHE batches (19 settled + 5 cancelled, 53,895 lots & 35,830,347 raw quote conserved with 0 dust)
- [`docs/HCU.md`](docs/HCU.md) — Full HCU / depth / gas table verifying every production call stays `<= 15M HCU` and `<= 4M depth` (including 0-HCU sub-quorum fast-cancel)
- [`docs/STATIC-ANALYSIS.md`](docs/STATIC-ANALYSIS.md) — Slither 0.11.6 report (0 Critical / 0 High)
- [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) — Blind adversarial red-team report & full remediation verification (`RT-01` through `RT-14`, 0 Critical / 0 High remaining)
- [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md) — Verified vs. BSC Mainnet prerequisites
- [`contracts/script/mutation.log`](contracts/script/mutation.log) — 5/5 substantive mutants killed
- [`keeper/test/keeper.test.ts`](keeper/test/keeper.test.ts) — 7/7 keeper tests + simulation dry-run (`100.6 MB` sim / `101.9 MB` live RSS `< 128 MB`)
- [`apps/web/src/test/callbook.test.tsx`](apps/web/src/test/callbook.test.tsx) — 23/23 web terminal tests + TypeScript typecheck + production Vite build + real headless Chromium CSP E2E (`0.0s` ready after background worker preload, `0` CSP / console errors)

---

## Simulated, Testnet & Self-Operated Component Disclosure

- **Local unit/fuzz/invariant/24-batch tests**: Run on `@fhevm/forge` 0.14.2 local FHEVM stack with mock 6-decimal `MockUSDC` and 18-decimal `MockWBNB` under unmodified OZ `ERC7984ERC20Wrapper`.
- **BSC Testnet fork tests (`Fork.t.sol`)**: Run against live BSC Testnet Zama Core contracts, `cUSDCMock` (`0xbD87...9e78`), `USDCMock` (`0xF468...24DC`), and `WBNB` (`0xae13...a7cd`), using `@fhevm/forge`'s cleartext fork wrapper and simulated KMS signatures (`forkUnknown()` for pre-fork total supply). By contrast, live Batches `#3`, `#5`, and `#9` verified **real Zama Relayer v2 threshold KMS signatures** on Chain 97.
- **Keeper `--sim` mode & tests**: Run against `SimulatedMarketAdapter` (in-memory deterministic simulator). Live keeper connects to real BSC RPC and Zama Relayer v2.
- **Testnet demo market-maker wallets**: Self-operated liquidity wallets across 6 disclosed side-separated addresses (`docs/live-proofs-chain97.json`); explicitly disclosed because their operator knows their own order sizes and separates demo vs. external order counts in the UI.

---

## Shared Foundation Disclosure

Callbook Exchange shares the core encrypted two-sided price-ladder auction mathematics and linked libraries (`Clearing`, `Orders`, `CallbookBook`, `TwoSidedMarket`, `MarketFactory`) with our sibling Callbook engine repository (`callbook`). Specific to `callbook-exchange`:
- Reduced full-side claim batch cap (`MAX_FULL_CLAIM_BATCH = 6`) enforcing `<= 15M HCU` across all production calls;
- Production `ConfidentialWBNB` (`ERC7984ERC20Wrapper` v0.5.3 + `ZamaMultiChainConfig` + `depositAndWrap`);
- Pure two-sided production contract tree with zero launch-mode dead code (0 High Slither findings);
- 24-batch continuous conservation test suite, chain 97 `cWBNB`/`cUSDCMock` fork integration, `DeployExchange.s.sol`, live Chain 97 Relayer v2 verification suite (`scripts/live-batches/`, `scripts/demo-mm/`), and the 128 MB TypeScript autonomous `keeper/` service.

---

## Known Limitations, Trust Assumptions & Next Milestones

- **Limitations & Trust Assumptions**: Detailed in [`THREAT-MODEL.md`](THREAT-MODEL.md) (§3 and §6).
- **Next Milestones**:
  1. External FHE + smart-contract security audit prior to BSC Mainnet (chain 56) launch after Zama mainnet activation.
  2. Re-calibrate keeper `FEE` and `HCULimit` parameters against live BSC Mainnet gas economics and official mainnet `cUSDT`/`cUSDC` wrappers.
  3. Expand continuous multi-pair markets via `MarketFactory` once additional official ERC-7984 assets launch on BNB Chain.

## Dependencies & License

Built with `@fhevm/solidity` 0.14.9 (BSD-3-Clause-Clear), `@fhevm/forge` 0.14.2, `@zama-fhe/sdk` 3.9.2 (BSD-3-Clause-Clear), OpenZeppelin `confidential-contracts` 0.5.3 (MIT), OpenZeppelin `contracts` 5.6.1 (MIT), React 19 (MIT), Vite 6 (MIT), and `viem` (MIT). Licensed under the [MIT License](LICENSE).
