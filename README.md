# Callbook Exchange

Trade BNB Chain orders in 60-second sealed uniform-price batch auctions without exposing your size or limit price before clearing — try wallet-free sealed bidding in 30 seconds. Across 95 live Chain-97 orders, **888 unauthorized ciphertext read attempts were rejected by ACL** (`78/78` public clearing control fields readable); base contracts are **deployed and verified on BSC Mainnet (Chain 56, 4/4 Sourcify + live `euint64` wrap); interactive sealed-order trading runs on BSC Testnet (Chain 97)**.

[Live Demo](https://callbook.sidecoo.com) · [2.5m Video](https://youtu.be/NHmp1kEdpEc) · [On-Chain Proof](docs/BREAKIN.md)

![Callbook Exchange Terminal — Wallet-Free Sealed Bidding & Break-In 2.0 ACL Audit](docs/media/callbook-ui.png)

*Zama Developer Program Season 6 · Admin-free, oracle-free Zama FHEVM + ERC-7984 (`cWBNB` / `cUSDCMock`) · Unaudited Software · [MIT License](LICENSE) · Team [`sidecoo`](https://sidecoo.com) (Binance Agent ID #8 / Pioneer #3)*

[GitHub](https://github.com/sidecoo/callbook-exchange) · [Break-In 2.0 Audit](docs/BREAKIN.md) · [BSC Mainnet (Chain 56) Proof](docs/MAINNET-READINESS.md) · [Forensic Trace Report](docs/FORENSIC-TRACE-REPORT.md) · [Agent Docs (`/skill.md`)](https://callbook.sidecoo.com/skill.md) · [`/llms.txt`](https://callbook.sidecoo.com/llms.txt) · [Zama Stack](docs/ZAMA_INTEGRATION.md) · [Academic Benchmarks & 72h BSC Data](docs/ACADEMIC-BENCHMARKS.md) · [Upstream `fhevm-lint` Issue](docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md) · [CI](.github/workflows/ci.yml)

---

## Try It in 30 Seconds (Zero Wallet Required)

1. **1-Click Live Chain-97 Buy/Sell Trade, Break-In 2.0 & Crack Challenge ([callbook.sidecoo.com](https://callbook.sidecoo.com))**
   - Click **Place a Real Sealed Buy / Sell (No Wallet · 30s)** to spin up a tab-local guest wallet, claim `0.002 tBNB` test gas from our rate-limited Chain-97 faucet (`https://callbook-faucet.sidecoo.com`), shield test `cUSDCMock` (Buy) or call `ConfidentialWBNB.depositAndWrap()` (Sell), seal `(q, L)` in browser WASM (`@zama-fhe/sdk` v3.9.2 with multi-RPC failover), clear on Chain 97, auto-decrypt your private fill & price improvement, and click **Try to Break Into My Own Order** or share a **Batch Invite Link + Offline SVG QR** so another participant joins the same 60s window. *(If the testnet faucet is paused or rate-limited, the UI automatically falls back to live local browser FHE encryption.)*
   - Inspect **Break-In 2.0 (`888 unauthorized ciphertext read attempts rejected by ACL` + `78/78` public control fields verified)** in [`docs/BREAKIN.md`](docs/BREAKIN.md) or click **Try to Break Into Order #5 (Live Zama ACL + Relayer Probe)** to spin up a fresh random zero-authorization wallet, check `BNB_ACL_HOST.persistAllowed()` across Order `#5`'s real encrypted `fill`/`limit`/`q` handles (`false`), and fire a genuinely signed Gateway Chain-`10901` EIP-712 request directly at Zama Relayer v2 (`/v2/user-decrypt`) to watch the live `HTTP 400 not_allowed_on_host_acl` refusal side-by-side with our immutable-`MARKET` 1-bit `CallbookComplianceAttester v2` (`0xf880…0FAa`).
   - Open **Crack It** to inspect our own legacy v5 static-MM subtraction flaw (`130 - 80 = 50` in Batch `#9`, fixed in v6) side-by-side with a live **v6 CSPRNG dynamic batch (`#20`, Order `#59`)** where public clearing totals (assuming the order filled) only constrain order size to `[1, 2,523]` lots until the owner voluntarily reveals their receipt.
2. **One-Command Live Chain-97 + Chain-56 Audits (`npm run verify:live` & `npm run break-in:all`)**
   - `npm run verify:live`: zero-dependency, zero-wallet read-only verification (`34/34`) covering live Chain-97 bytecode (`K=32`, 60s), Sourcify `6/6` (+ BscScan Testnet `6/6` dual-verified), `CallbookComplianceAttester` v2 immutable `MARKET` binding, 8-probe `BNB_ACL_HOST` isolation, rolling price-ladder anchor batches (`#13/#15/#17`), dynamic v6 batches (`#20/#22`), `484 B` calldata invariant, **faucet / keeper / demo-MM gas reserve threshold alerts**, Zama Relayer v2 KMS decryption, **and live BSC Mainnet (Chain 56) Zama FHEVM base deployment (`4/4` Sourcify verified, `protocolId=1`, live `depositAndWrap(0.0001 BNB)` tx receipt & `ACL.isAllowed`, and Chain-56 `HCULimit` 20M/5M)**.
   - `npm run break-in:all`: exhaustive live probe across **all 888 unique sealed order handles (95 orders) — 888 unauthorized ciphertext read attempts rejected by ACL (0 opened)** on both `BNB_ACL_HOST` and Zama Relayer v2 (`18/18` chunks `HTTP 400 not_allowed_on_host_acl`), paired with a **positive control group of 78/78 settled clearing fields (13 batches × 6 fields) -> 100% bit-exact readable**.
3. **Watch 2.5m Demo Walkthrough** — [https://youtu.be/NHmp1kEdpEc](https://youtu.be/NHmp1kEdpEc).

---

## Real BSC Mainnet Extraction & Architecture Specifications

On public BSC order flow, pre-clearing order-flow copying and launch sniping extract measurable value. In our 72h BSC Mainnet dataset (`blocks 139,445,529–140,021,132`, ~990k swaps across Flap, four.meme, and graduated PancakeSwap V2 pools, [`docs/ACADEMIC-BENCHMARKS.md`](docs/ACADEMIC-BENCHMARKS.md)), **9.3%** of Flap launches saw external non-creator buys in block 0 (**90.7%** without block-0 external buys; **19.7%** sniped within 3 blocks, `+60.1` to `+102.3 BNB` realized lower bound). By contrast, classic DEX sandwiches were a small share of this BSC window (**8 strict valid sandwiches / `$394` total victim loss** across trailing-24h sampled pools, since most BSC retail flow uses private RPCs); one verifiable PancakeSwap V2 example is **Block [`139,925,428`](https://bscscan.com/block/139925428)** (`GOAT/WBNB` `0xd2ff…b8e9`, `txIndex 4 -> 5 -> 6`: frontrun [`0xc452…e416`](https://bscscan.com/tx/0xc452434fa8b48101b392c993053d6dbf0d679e24e7a03398a06718a7f00ae416), victim [`0xaab2…e4c6`](https://bscscan.com/tx/0xaab2647ffc5e3a912e6545607ce6ee6d0e6d2bfc598aa7b3f936e37097bce4c6) `-730.9 bps` output shortfall / `+788.5 bps` price penalty / `0.021100 WBNB` lost / `0`-wei V2 formula residual, backrun [`0x6818…7de0`](https://bscscan.com/tx/0x68187c6cc817dfb81205440d124d2a36a8dc8dd87c1d4405ebb706301a1b7de0)). Callbook Exchange's primary value is hiding order size and limit price during price discovery, while structurally neutralizing intra-batch sandwiches as a corollary.

| Architecture Dimension | Callbook Exchange Specification | Live Chain-97 Verification Evidence |
| --- | --- | --- |
| **Price Discovery / Oracles** | **Zero External Oracles** — Endogenous 32-tick rolling price ladder (`0.5%/tick`, `minAnchorVolume = 10,000 lots`) | Batches `#13/#15/#17` moved anchor live: `$600 -> $606 -> $612 -> $606` |
| **Scalability & HCU Complexity** | **`O(1)` 6-Step Clearing · 1,024 Orders Per Side** (`MAX_ORDERS = 1024`, no 6-order HCU ceiling) | `<= 14.71M HCU` (local meter); 18-order stress Batch `#11` settled live |
| **Cadence & Conservation** | **60s Sealed Batch** · Zero-dust telescoping cumulative-floor pro-rata rationing | 24-batch proof (`53,895 lots`, `0` dust) + live Batch `#5` (`289/447`) |
| **Compliance & Disclosure** | **1-Bit `CallbookComplianceAttester v2` (`immutable MARKET`)** + `disclose()` + revocable `IACL` | `0xf880…0FAa` issues 1-bit uniform-price fill attestation (`fill > 0 && limit > k*`, `true`) while raw fill/limit stay `ACL Denied` |
| **Zero-Friction Access & Break-In** | **0-Wallet Guest Buy/Sell (30s) + Invite QR** + **Break-In 2.0 (888 unauthorized ciphertext read attempts rejected by ACL, `78/78` control)** | Live faucet worker + browser WASM encrypt + `18/18` Relayer v2 `HTTP 400 not_allowed_on_host_acl` |
| **Calldata & Verification** | **`484 B` Constant Calldata** · **20/20 Unique CSPRNG Calldata Handles** · **6/6 Dual-Verified** | [`docs/FORENSIC-TRACE-REPORT.md`](docs/FORENSIC-TRACE-REPORT.md) · [`docs/BREAKIN.md`](docs/BREAKIN.md) · Sourcify (`6/6`) + BscScan (`6/6`) |

---

## Who Sees What (Honest Confidentiality Boundaries)

Full 10×9 visibility matrix and trust assumptions: [`visibility.json`](visibility.json) and [`THREAT-MODEL.md`](THREAT-MODEL.md).

| Surface | Public On-Chain | Encrypted (FHE Ciphertext) | Who Can Decrypt / Honest Boundary |
| --- | --- | --- | --- |
| **Order size (`q`) & limit (`L`)** | Opaque handles (`484 B` calldata in tested SDK samples) | `euint64 q`, `euint8 L` sealed in browser WASM | Owner + up to 3 **permanent** `disclose()` viewers (EIP-712 `userDecrypt`) |
| **32-level book depth (`DL_k`, `SL_k`)** | Only clearing-boundary aggregates (`A_p`, `A_lvl`, `T`) publish after clearing; all other levels stay unrevealed | Contract-only FHE ciphertexts (zero user/keeper ACL) | **Nobody** can decrypt individual levels directly *(subtraction bounds still apply if counterparty sizes are known)* |
| **Escrow, fills, payments & refunds** | Fixed 2 ERC-7984 transfers per settled order (1 per refund) | `euint64` receipt handles | Owner, **permanent** per-order `disclose()` viewers, or **revocable** contract-scoped `IACL` delegate |
| **1-Bit Compliance Attestations** | Attestation ID, order ID, clearing price & block | 1-bit `ebool` (`fill > 0 && limit > k*` or `fill >= minLots`) | Designated verifier decrypts **only the 1-bit uniform-price fill attestation**; raw fill & limit remain `ACL Denied` |
| **Batch clearing & L1 envelope** | 6-field tuple (`ok, k*, T, buyersRationed, A_p, A_lvl`), wallet, buy/sell `side`, `0.0001 BNB` fee | Tuple masked to `0` if batch fails (`<3` quorum or `T=0`) | Public via Zama KMS `FHE.checkSignatures()`; `side`, wallet, timestamps, and ERC-20 wrap/unwrap amounts are public by design |

---

## Live BSC Testnet (Chain 97) Verification Receipts

All receipts below executed against our immutable, Sourcify-verified `TwoSidedMarket` (`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`), zero-redeploy `CallbookComplianceAttester` v2 (`0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa`, bound to immutable `MARKET`, superseding legacy v1 `0xb4BC7d80c0E34eAF90e5FbD5743A02F3840412Ce`), official `cUSDCMock` (`0xbD87...9e78`), Zama Relayer v2, `BNB_ACL_HOST`, and `BNB_KMS_VERIFIER`.

| Live Proof (Chain 97) | Batch / Target | Outcome | Verified Details | Live BscScan Tx |
| --- | :---: | --- | --- | --- |
| **v6 CSPRNG Dynamic Counterparties (Leak Fixed)** | `#20`, `#22` | `SETTLED` | Separate test wallet (ours) Order `#59` (`175 lots @ $618 -> $603`, **`+$15/BNB = +2.43%`**, `T=2,623`, public bounds **`[1, 2,523]`** assuming filled) & Order `#65` (`230 lots @ $615 -> $609`, `+$6/BNB`, `T=1,387`, bounds **`[1, 1,337]`** assuming filled); **0 cross-batch raw calldata input-handle reuse** (20/20 unique on Chain 97), **0/50** exact extractions in offline Monte Carlo sim (`scripts/verify-dynamic-mm-privacy.mjs`, ~1.5%–3.6% narrow `<=2`-candidate edge cases) | [settle #20](https://testnet.bscscan.com/tx/0x3d6b467eff7d77e7ffdcc882d3cec4de8eceac827b6709d3203ce8e2f211415d) · [settle #22](https://testnet.bscscan.com/tx/0xc2ee3ffbb00fd10f0a6aa9425e8ba5cbac0a3e2412bb3da8cd9353198b2e627a) |
| **Endogenous Rolling Price Ladder (`>=10,000 lots`)** | `#13`, `#15`, `#17` | `3 ANCHORS` | 3 qualifying demo batches moved on-chain `latestSettled` & `ladderId` without any oracle: **`$600 -> $606` (`T=10,200`) -> `$612` (`T=10,500`) -> `$606` (`T=10,200`)**; Batch `#19` opened with `source=#17`, center `$606` | [#13](https://testnet.bscscan.com/tx/0xc8a1fe1941f208a9ed1e79771679183160e946af22e06a8763c159da7cef1c9f) · [#15](https://testnet.bscscan.com/tx/0xac2dac683d5b68e9e292250b1354e1a581667933219d59399ff48a9a438d10dc) · [#17](https://testnet.bscscan.com/tx/0x8bf8645e4978a818e7c88bb32184e4f98f591a758ecf7896a7937e9d9671a20c) |
| **1-Bit Compliance Attester v2 (Zero Core Redeploy)** | Order `#5` | `1-BIT TRUE` | `proveBestExecution` & `proveFillAtLeast(50)` via v2 plugin bound to immutable `MARKET` (reverts `InvalidMarket` on spoofed markets); zero-fund verifier (`0x5Ac1...aFA6`) decrypted both 1-bit `ebool` proofs `== true` (`6.5 s`) while `BNB_ACL_HOST.persistAllowed` on raw fill & limit stayed `false` | [bestExec](https://testnet.bscscan.com/tx/0x62e568e56bea0455b4ac5f0a3b6e6f7fe0f1ae9643382c6e3795783405753a52) · [fill>=50](https://testnet.bscscan.com/tx/0x00cbe97fd951ca0b574f7aabc8cbd4b1aa4916292982ac7565bf3e8d747f25ae) |
| **Uniform Clearing, Rationing & Fast-Cancel** | `#3`, `#5`, `#7` | `SETTLED / CANCEL` | `#3` (`$603`, `T=370`, Order `#5` **`+$9/BNB = +1.47%`**); `#5` pro-rata zero-dust rationing (`289/447`); `#7` sub-quorum `0-HCU` fast-cancel + full principal refunds | [#3](https://testnet.bscscan.com/tx/0x7262cbc8ad2f5b26a12263c8326612f900fe852a322988ddc43e83c09d7b7c54) · [#5](https://testnet.bscscan.com/tx/0xf02b17ab8b5207238fa77772e6a1a78981a2c17e36beb2f2f2a7a79c880003c3) · [#7](https://testnet.bscscan.com/tx/0x2072bf9c6a954716927cc4c76cd983f480162d04bf80df2cbc4cf09151d8eac7) |
| **18-Order Multi-Tick Stress + Revocable `IACL`** | `#11`, `ACL` | `SETTLED / REVOKED` | 18 orders (`484 B` identical calldata) cleared in `O(1)` 6 `clearStep`s + 7 HCU-safe claim chunks (`90.4 MB` RSS keeper); `BNB_ACL_HOST` `delegateForUserDecryption` + `revokeDelegationForUserDecryption` verified on-chain | [#11](https://testnet.bscscan.com/tx/0xc94acaea8e0317dae4758dc8e6741ce1f64d5a54781a7ea979832873e28fad5a) · [revoke](https://testnet.bscscan.com/tx/0x552d63194271d8edee97432b727c650612752d8662afb541123885ec7296884d) |

> **Honest Attribution & Legacy v5 Note**: Testnet liquidity batches (`#3/#5/#7/#11/#13/#15/#17`) and demo-MM backfills use 6 explicitly disclosed side-separated self-operated wallets (never claimed as third-party volume); Orders `#17`, `#59`, and `#65` were submitted from a **Separate test wallet (ours)** outside the 6 MM wallets. Legacy v5 Batch `#9` had fixed static bot quotes (`80@L17`) that allowed `130 - 80 = 50` extraction; we replaced the bot with per-batch CSPRNG dynamic quotes & fresh per-batch FHE encryption in v6 and publish the full before/after in **Crack It**.

---

## Deployed Contracts (BSC Testnet · Chain 97 · 6/6 Sourcify + BscScan Testnet Dual-Verified)

| Contract | Address | Dual Verification / Role |
| --- | --- | --- |
| **`TwoSidedMarket` (`cWBNB/cUSDCMock`)** | [`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`](https://testnet.bscscan.com/address/0xD0D4DEa970Ff4a908A964d094aCf84D79840301E#code) | Immutable EIP-1167 clone (`K=32`, 60s, `minAnchorVolume=10,000`, `deadline=3600s`) · BscScan Proxy verified (`-> 0x2203…6164`) |
| **`CallbookComplianceAttester`** *(v2 plugin)* | [`0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa`](https://testnet.bscscan.com/address/0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa#code) | [Sourcify `exact_match`](https://repo.sourcify.dev/97/0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa) + BscScan Verified · Immutable `MARKET` binding (`0xD0D4...301E`), 1-bit `proveBestExecution` & `proveFillAtLeast` *(supersedes v1 `0xb4BC...12Ce`)* |
| **`ConfidentialWBNB` (`cWBNB`)** | [`0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4`](https://testnet.bscscan.com/address/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4#code) | [Sourcify `exact_match`](https://repo.sourcify.dev/97/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4) + BscScan Verified · Unmodified OZ `ERC7984ERC20Wrapper` v0.5.3 + `depositAndWrap` |
| **`MarketFactory` + Implementation** | [`0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c`](https://testnet.bscscan.com/address/0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c#code) | Sourcify (`match`) + BscScan Verified · Impl [`0x220384A170F31625e7f71b04F8514F1bE5386164`](https://testnet.bscscan.com/address/0x220384A170F31625e7f71b04F8514F1bE5386164#code) · Zero admin/owner |
| **`Clearing` + `Orders` Libraries** | [`0x4A8535B6B889F232a15049FE550B79c085032494`](https://testnet.bscscan.com/address/0x4A8535B6B889F232a15049FE550B79c085032494#code) | Sourcify (`exact_match`) + BscScan Verified · `Orders` [`0x2F5E5eC0241a5269a1DAA32423005858BE58d912`](https://testnet.bscscan.com/address/0x2F5E5eC0241a5269a1DAA32423005858BE58d912#code) |
| **Zama Official Dependencies** | `cUSDCMock` `0xbD87...9e78` · `ACL` `0x9Adac873...ac36` | `KMS` `0x1F7C...cdcB` · `HCULimit` `0x7bDf...441E` (20M/5M) · `Registry` `0x84c5...Db43` |

---

## Live BSC Mainnet (Chain 56) Zama FHEVM Deployment & `depositAndWrap` Proof (`4/4` Sourcify Verified)

> **Honest Mainnet Scope**: Zama has **not** publicly announced BNB Mainnet launch yet, and `https://relayer.mainnet.zama.org` currently returns `HTTP 403` pending launch-partner API key access (request submitted to `developer@zama.org`). `MarketFactory` is intentionally kept **fail-closed** until official Zama `cUSDT`/`cUSDC` (`QUOTE_TOKEN`) and Relayer access are live (zero unaudited mainnet trading funds at risk). The live Chain-56 deployment below proves **real live on-chain compatibility** with Zama's live BSC Mainnet host stack (`ACL v0.5.0`, `FHEVMExecutor v0.6.0`, `KMSVerifier v0.4.0` 7/13 quorum, `HCULimit v0.5.0` 20M/5M) and official Mainnet WBNB (`0xbb4C…095c`).

| Chain-56 Contract / Live Tx | Address / Tx Hash | Live Proof & Sourcify Verification |
| --- | --- | --- |
| **`ConfidentialWBNB` (`cWBNB`)** | [`0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a`](https://bscscan.com/address/0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a) | [Sourcify (`match`)](https://repo.sourcify.dev/56/0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a) · `confidentialProtocolId() == 1` · `underlying() == WBNB (0xbb4C…095c)` · `rate = 1e12` · [deploy tx](https://bscscan.com/tx/0xbd7e93cd0b43cc0f0be483016b25e76146ee7d0010bc527db9aa0a0491388a8d) |
| **`TwoSidedMarket` (Implementation)** | [`0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0`](https://bscscan.com/address/0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0) | [Sourcify (`match`)](https://repo.sourcify.dev/56/0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0) · `confidentialProtocolId() == 1` · linked to Chain-56 `Clearing` + `Orders` · [deploy tx](https://bscscan.com/tx/0x17b8d0029d97cda3b753c0a047ecbbfbfd873e1387c00bd00d41b984d2c44af6) |
| **`Clearing` (Library · CREATE2)** | [`0x4A8535B6B889F232a15049FE550B79c085032494`](https://bscscan.com/address/0x4A8535B6B889F232a15049FE550B79c085032494) | [Sourcify (`match`)](https://repo.sourcify.dev/56/0x4A8535B6B889F232a15049FE550B79c085032494) · Identical deterministic CREATE2 address as Chain 97 · [deploy tx](https://bscscan.com/tx/0x8e1a8d1c6336682b2ee8c52e61c96fac38dd09335fd2170855f3186d7c8b14e0) |
| **`Orders` (Library · CREATE2)** | [`0x2F5E5eC0241a5269a1DAA32423005858BE58d912`](https://bscscan.com/address/0x2F5E5eC0241a5269a1DAA32423005858BE58d912) | [Sourcify (`match`)](https://repo.sourcify.dev/56/0x2F5E5eC0241a5269a1DAA32423005858BE58d912) · Identical deterministic CREATE2 address as Chain 97 · [deploy tx](https://bscscan.com/tx/0x5f7744bf5e0b52e672b7dd8f406161d6d91612b0dc284e33c33305eab880bfa9) |
| **Live `depositAndWrap(0.0001 BNB)`** | [`0x58d3ce76…3af5c7f17`](https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17) | Block `#142,767,347` · `362,920 gas` · minted live Chain-56 `euint64` handle `0x9beff4dd…00380500` · Chain-56 `ACL.isAllowed(deployer) == true`, `persistAllowed(cWBNB) == true`, `persistAllowed(stranger) == false` |

Full Chain-56 receipt ledger: [`docs/live-v7-bsc-mainnet-chain56.json`](docs/live-v7-bsc-mainnet-chain56.json) · Readiness matrix: [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md).

---

## Architecture, Security & Reproducible Verification

- **HCU Safety Envelope (`Local FHEVM Meter`)**: Every `K=32` production call measures `<= 14.71M HCU` and `<= 3.68M depth` on `@fhevm/forge` 0.14.2's local HCU meter (`docs/HCU.md`); all live Chain-97 settlements and multi-chunk claims (`MAX_FULL_CLAIM_BATCH=6`, `MAX_RATIONED_CLAIM_BATCH=2`) succeeded cleanly inside Chain 97's 20M HCU / 5M depth limits.
- **Static Analysis & Adversarial Hardening**: Slither 0.11.6 (`0 Critical, 0 High`, [`docs/STATIC-ANALYSIS.md`](docs/STATIC-ANALYSIS.md)), 12-rule `fhevm-lint.mjs` (`7 files scanned, 0 errors`; 3 false positives in third-party `fhevm-lint v1.0.0` reported at `0xE1337/fhevm-skill#1`, documented in [`docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md`](docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md)), 5/5 substantive mutants killed (`contracts/script/mutation.log`), and blind red-team audit `RT-01..RT-14` resolved ([`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md)).
- **Autonomous Infra**: 24/7 TypeScript keeper (`keeper/`, `<= 128 MB` Docker cap, `66.1 MB` live RSS) + CSPRNG dynamic testnet counterparty bot (`scripts/demo-mm/counterparty-bot.ts`, daily cap 200, fixed `>= 2` cover quotes/side, receipt-confirmed retries, 0 cross-batch raw calldata input-handle reuse) + rate-limited Guest Gas Faucet Worker (`scripts/guest-faucet-worker/`, `https://callbook-faucet.sidecoo.com`) + deployment-ready Goldsky Turbo Pipeline (`goldsky/pipeline.yaml`).
- **Cryptographic Primitive & Post-Quantum Boundary**: Zama TFHE ciphertexts rely on lattice-based hardness (`LWE/RLWE`, not BN254 Groth16 SNARKs); however, Zama KMS threshold decryption signatures (`FHE.checkSignatures`), EIP-712 `userDecrypt` permits, and BSC L1 transactions use ECDSA (`secp256k1`). Callbook Exchange therefore does **not** claim end-to-end post-quantum security.
- **BSC Mainnet (Chain 56) Live Proof & Readiness**: Base contracts (`Clearing`, `Orders`, `ConfidentialWBNB`, `TwoSidedMarket` impl) are **live on BSC Mainnet (Chain 56)** and **4/4 verified on Sourcify** against Zama's live Chain-56 host contracts (`ACL v0.5.0`, `FHEVMExecutor v0.6.0`, `KMSVerifier v0.4.0` 7/13 quorum, `HCULimit v0.5.0` 20M/5M, `InputVerifier v0.2.0`), with a real live [`depositAndWrap(0.0001 BNB)`](https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17) minting encrypted `euint64` handle `0x9beff4dd…00380500` (`total gas 9,340,033 @ 0.06 gwei = 0.000560 BNB`). `MarketFactory` remains fail-closed pending official Zama `cUSDT`/`cUSDC` (`QUOTE_TOKEN`) and Zama's public BNB Mainnet Relayer launch (`relayer.mainnet.zama.org` returns HTTP 403 without an API key; requested via `developer@zama.org`). Full breakdown in [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md) and [`docs/live-v7-bsc-mainnet-chain56.json`](docs/live-v7-bsc-mainnet-chain56.json). Academic foundations (`Budish et al. QJE 2015`, `ACM EC '25`, `arXiv:2609.27100`, `arXiv:2610.12535`), 72h BSC Mainnet empirical data, and BNB Chain's 5 Exposure Surfaces live in [`docs/ACADEMIC-BENCHMARKS.md`](docs/ACADEMIC-BENCHMARKS.md).

```sh
# 1. Contracts — 48 local tests (excl. 3 live Chain-97/Chain-56 fork tests): 7/7 ComplianceAttesterTest + 24-batch 0-dust + I1-I13 invariants + HCU
cd contracts && npm install --legacy-peer-deps && forge test --no-match-contract ForkTest -vv && npm run lint:fhevm

# 2. Autonomous Keeper (7/7 tests + deterministic sim) & Dynamic MM Privacy Check (offline Monte Carlo sim + calldata reuse self-test)
cd keeper && npm install && npm run typecheck && npm test && npm run sim
node scripts/verify-dynamic-mm-privacy.mjs 50

# 3. Web Terminal (Vitest + TypeScript + Vite build + headless Chromium CSP E2E) & Live Chain-97 Audits
cd apps/web && npm install && npm run typecheck && npm test && npm run build && python scripts/e2e_csp_verify.py
npm run verify:live
npm run break-in:all
```

### Verification Evidence Index & Disclosures

Machine-readable ledger: [`evidence.json`](evidence.json) · Live JSON transcripts: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json), [`docs/live-v3-proofs-chain97.json`](docs/live-v3-proofs-chain97.json), [`docs/live-v6-attester-proof-chain97.json`](docs/live-v6-attester-proof-chain97.json), [`docs/live-v6-ladder-move-chain97.json`](docs/live-v6-ladder-move-chain97.json), [`docs/live-v6-dynamic-mm-proof-chain97.json`](docs/live-v6-dynamic-mm-proof-chain97.json), [`docs/CONTINUOUS-20-BATCHES.md`](docs/CONTINUOUS-20-BATCHES.md).

- **Shared Foundation**: Core clearing libraries (`Clearing`, `Orders`, `CallbookBook`, `TwoSidedMarket`, `MarketFactory`) share the mathematical engine of our sibling `callbook` repo, extended here with `MAX_FULL_CLAIM_BATCH = 6`, `ConfidentialWBNB`, `CallbookComplianceAttester`, 24-batch conservation, 128 MB autonomous keeper, CSPRNG dynamic MM, guest trade sandbox, and live Chain-97 proofs.
- **Dependencies & License**: `@fhevm/solidity` 0.14.9, `@fhevm/forge` 0.14.2, `@zama-fhe/sdk` 3.9.2, OpenZeppelin `confidential-contracts` 0.5.3, React 19, Vite 6, `viem`. [MIT License](LICENSE).
