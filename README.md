# Callbook Exchange (`callbook-exchange`)

### **Trade size without showing size. Try to break it.**

**Callbook Exchange** runs admin-free, oracle-free **60-second sealed uniform-price batch auctions** on BNB Smart Chain (**Zama Developer Program Season 6** · Zama FHEVM + ERC-7984 `cWBNB` / `cUSDCMock`). Order sizes (`q`), limit prices (`L`), and non-boundary book depth stay encrypted on-chain through matching; matched orders clear at one uniform price with zero dust, hiding pre-clearing order intent and neutralizing intra-batch ordering priority.

[Live Terminal](https://callbook.sidecoo.com) · [Demo Video](https://youtu.be/Q_8uTqbdWhU) · [GitHub](https://github.com/sidecoo/callbook-exchange) · [Agent Docs (`/skill.md`)](https://callbook.sidecoo.com/skill.md) · [`/llms.txt`](https://callbook.sidecoo.com/llms.txt) · [Zama Stack](docs/ZAMA_INTEGRATION.md) · [Academic Benchmarks & 72h BSC Data](docs/ACADEMIC-BENCHMARKS.md) · [Upstream `fhevm-lint` Issue](docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md) · [CI](.github/workflows/ci.yml) · [MIT License](LICENSE) · *Unaudited Testnet Software (Chain 97) · Team [`sidecoo`](https://sidecoo.com) (Binance Agent ID #8 / Pioneer #3)*

---

## Try It in 60 Seconds (Zero Wallet Required)

1. **1-Click Live Chain-97 Trade & Crack Challenge ([callbook.sidecoo.com](https://callbook.sidecoo.com))**
   - Click **Place a Real Sealed Order (No Wallet)** to spin up a tab-local guest wallet, claim `0.002 tBNB` test gas from our rate-limited Chain-97 faucet (`https://callbook-faucet.sidecoo.com`), shield test `cUSDCMock`, seal `(q, L)` in browser WASM (`@zama-fhe/sdk` v3.9.2), clear on Chain 97, and auto-decrypt your private fill & price improvement beside the public ciphertexts. *(If the testnet faucet is paused or rate-limited, the UI automatically falls back to live local browser FHE encryption.)*
   - Open **Crack It** to inspect our own legacy v5 static-MM subtraction flaw (`130 - 80 = 50` in Batch `#9`, fixed in v6) side-by-side with a live **v6 CSPRNG dynamic batch (`#20`, Order `#59`)** where public clearing totals (assuming the order filled) only constrain order size to `[1, 2,523]` lots until the owner voluntarily reveals their receipt.
2. **One-Command Live Chain-97 Audit (`npm run verify:live`)**
   - Zero dependencies, zero wallet, ~15 s read-only verification of live Chain-97 bytecode (`K=32`, 60s), Sourcify `6/6`, `CallbookComplianceAttester` 1-bit proofs, 8-probe `BNB_ACL_HOST` isolation, rolling price-ladder anchor batches (`#13/#15/#17`), dynamic v6 batches (`#20/#22`), `484 B` calldata invariant, and Zama Relayer v2 KMS decryption.
3. **Watch Demo Walkthrough** — [https://youtu.be/Q_8uTqbdWhU](https://youtu.be/Q_8uTqbdWhU).

---

## Who Sees What (Honest Confidentiality Boundaries)

Full 10×9 visibility matrix and trust assumptions: [`visibility.json`](visibility.json) and [`THREAT-MODEL.md`](THREAT-MODEL.md).

| Surface | Public On-Chain | Encrypted (FHE Ciphertext) | Who Can Decrypt / Honest Boundary |
| --- | --- | --- | --- |
| **Order size (`q`) & limit (`L`)** | Opaque handles (`484 B` calldata in tested SDK samples) | `euint64 q`, `euint8 L` sealed in browser WASM | Owner + up to 3 **permanent** `disclose()` viewers (EIP-712 `userDecrypt`) |
| **32-level book depth (`DL_k`, `SL_k`)** | Only clearing-boundary aggregates (`A_p`, `A_lvl`, `T`) publish after clearing; all other levels stay unrevealed | Contract-only FHE ciphertexts (zero user/keeper ACL) | **Nobody** can decrypt individual levels directly *(subtraction bounds still apply if counterparty sizes are known)* |
| **Escrow, fills, payments & refunds** | Fixed 2 ERC-7984 transfers per settled order (1 per refund) | `euint64` receipt handles | Owner, **permanent** per-order `disclose()` viewers, or **revocable** contract-scoped `IACL` delegate |
| **1-Bit Compliance Attestations** | Attestation ID, order ID, clearing price & block | 1-bit `ebool` (`bestExecution` or `fill >= minLots`) | Designated verifier decrypts **only the 1-bit boolean**; raw fill & limit remain `ACL Denied` |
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

## Deployed Contracts (BSC Testnet · Chain 97 · 6/6 Sourcify Verified)

| Contract | Address | Sourcify / Role |
| --- | --- | --- |
| **`TwoSidedMarket` (`cWBNB/cUSDCMock`)** | [`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`](https://testnet.bscscan.com/address/0xD0D4DEa970Ff4a908A964d094aCf84D79840301E) | Immutable EIP-1167 clone (`K=32`, 60s, `minAnchorVolume=10,000`, `deadline=3600s`) |
| **`CallbookComplianceAttester`** *(v2 plugin)* | [`0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa`](https://testnet.bscscan.com/address/0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa) | [Sourcify `exact_match`](https://repo.sourcify.dev/97/0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa) · Immutable `MARKET` binding (`0xD0D4...301E`), 1-bit `proveBestExecution` & `proveFillAtLeast` *(supersedes v1 `0xb4BC...12Ce`)* |
| **`ConfidentialWBNB` (`cWBNB`)** | [`0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4`](https://testnet.bscscan.com/address/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4) | [Sourcify `exact_match`](https://repo.sourcify.dev/97/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4) · Unmodified OZ `ERC7984ERC20Wrapper` v0.5.3 + `depositAndWrap` |
| **`MarketFactory` + Implementation** | [`0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c`](https://testnet.bscscan.com/address/0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c) | Verified (`match`) · Impl `0x220384A170F31625e7f71b04F8514F1bE5386164` · Zero admin/owner |
| **`Clearing` + `Orders` Libraries** | [`0x4A8535B6B889F232a15049FE550B79c085032494`](https://testnet.bscscan.com/address/0x4A8535B6B889F232a15049FE550B79c085032494) | Verified (`exact_match`) · `Orders` `0x2F5E5eC0241a5269a1DAA32423005858BE58d912` |
| **Zama Official Dependencies** | `cUSDCMock` `0xbD87...9e78` · `ACL` `0x9Adac873...ac36` | `KMS` `0x1F7C...cdcB` · `HCULimit` `0x7bDf...441E` (20M/5M) · `Registry` `0x84c5...Db43` |

---

## Architecture, Security & Reproducible Verification

- **HCU Safety Envelope (`Local FHEVM Meter`)**: Every `K=32` production call measures `<= 14.71M HCU` and `<= 3.68M depth` on `@fhevm/forge` 0.14.2's local HCU meter (`docs/HCU.md`); all live Chain-97 settlements and multi-chunk claims (`MAX_FULL_CLAIM_BATCH=6`, `MAX_RATIONED_CLAIM_BATCH=2`) succeeded cleanly inside Chain 97's 20M HCU / 5M depth limits.
- **Static Analysis & Adversarial Hardening**: Slither 0.11.6 (`0 Critical, 0 High`, [`docs/STATIC-ANALYSIS.md`](docs/STATIC-ANALYSIS.md)), 12-rule `fhevm-lint.mjs` (`7 files scanned, 0 errors`; 3 false positives in third-party `fhevm-lint v1.0.0` reported at `0xE1337/fhevm-skill#1`, documented in [`docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md`](docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md)), 5/5 substantive mutants killed (`contracts/script/mutation.log`), and blind red-team audit `RT-01..RT-14` resolved ([`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md)).
- **Autonomous Infra**: 24/7 TypeScript keeper (`keeper/`, `<= 128 MB` Docker cap, `66.1 MB` live RSS) + CSPRNG dynamic testnet counterparty bot (`scripts/demo-mm/counterparty-bot.ts`, daily cap 200, fixed `>= 2` cover quotes/side, receipt-confirmed retries, 0 cross-batch raw calldata input-handle reuse) + rate-limited Guest Gas Faucet Worker (`scripts/guest-faucet-worker/`, `https://callbook-faucet.sidecoo.com`) + deployment-ready Goldsky Turbo Pipeline (`goldsky/pipeline.yaml`).
- **BSC Mainnet (Chain 56)**: Not deployed; verified properties vs. external Zama mainnet prerequisites are listed in [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md). Academic foundations (Budish et al. *QJE* 2015, ACM EC '25, `arXiv:2609.27100`, `arXiv:2610.12535`), 72h BSC Mainnet empirical data, and BNB Chain's 5 Exposure Surfaces live in [`docs/ACADEMIC-BENCHMARKS.md`](docs/ACADEMIC-BENCHMARKS.md).

```sh
# 1. Contracts (48 local tests incl. 7/7 ComplianceAttesterTest + 24-batch 0-dust + I1-I13 invariants + HCU + 2 Chain-97 fork tests)
cd contracts && npm install --legacy-peer-deps && forge test --no-match-contract ForkTest -vv && npm run lint:fhevm

# 2. Autonomous Keeper (7/7 tests + deterministic sim) & Dynamic MM Privacy Check (offline Monte Carlo sim + calldata reuse self-test)
cd keeper && npm install && npm run typecheck && npm test && npm run sim
node scripts/verify-dynamic-mm-privacy.mjs 50

# 3. Web Terminal (30/30 Vitest + TypeScript + Vite build + headless Chromium CSP E2E) & Live Chain-97 Audit
cd apps/web && npm install && npm run typecheck && npm test && npm run build && python scripts/e2e_csp_verify.py
npm run verify:live
```

### Verification Evidence Index & Disclosures

Machine-readable ledger: [`evidence.json`](evidence.json) · Live JSON transcripts: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json), [`docs/live-v3-proofs-chain97.json`](docs/live-v3-proofs-chain97.json), [`docs/live-v6-attester-proof-chain97.json`](docs/live-v6-attester-proof-chain97.json), [`docs/live-v6-ladder-move-chain97.json`](docs/live-v6-ladder-move-chain97.json), [`docs/live-v6-dynamic-mm-proof-chain97.json`](docs/live-v6-dynamic-mm-proof-chain97.json), [`docs/CONTINUOUS-20-BATCHES.md`](docs/CONTINUOUS-20-BATCHES.md).

- **Shared Foundation**: Core clearing libraries (`Clearing`, `Orders`, `CallbookBook`, `TwoSidedMarket`, `MarketFactory`) share the mathematical engine of our sibling `callbook` repo, extended here with `MAX_FULL_CLAIM_BATCH = 6`, `ConfidentialWBNB`, `CallbookComplianceAttester`, 24-batch conservation, 128 MB autonomous keeper, CSPRNG dynamic MM, guest trade sandbox, and live Chain-97 proofs.
- **Dependencies & License**: `@fhevm/solidity` 0.14.9, `@fhevm/forge` 0.14.2, `@zama-fhe/sdk` 3.9.2, OpenZeppelin `confidential-contracts` 0.5.3, React 19, Vite 6, `viem`. [MIT License](LICENSE).
