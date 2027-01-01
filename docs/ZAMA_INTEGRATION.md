# Zama Protocol Full-Stack Integration Map (`callbook-exchange`)

This single-page reference maps every layer of the Zama FHEVM & ERC-7984 stack integrated into **Callbook Exchange** on **BNB Smart Chain Testnet (Chain ID 97, Zama protocol ID `10001`)**.

---

## 1. Zama Stack Surface Coverage

| Zama Layer | Component / Version | Callbook Exchange Integration | Verification Status |
| --- | --- | --- | --- |
| **Smart Contract FHE Library** | `@fhevm/solidity@0.14.9` + `ZamaMultiChainConfig` | 5-bit encrypted price mux (`euint8`), encrypted lot/escrow accounting (`euint64`/`euint128`), 6-step O(1) bounded clearing (`Clearing.sol`, `Orders.sol`, `CallbookBook.sol`, `TwoSidedMarket.sol`) + 1-bit `CallbookComplianceAttester` v2 | **6/6** Sourcify + BscScan Testnet dual-verified on Chain 97; Chain-56 fork verified (`ACL v0.5.0`, `FHEVMExecutor v0.6.0`, `KMSVerifier v0.4.0`); 0 errors in `fhevm-lint.mjs` |
| **Confidential Token Standard** | OpenZeppelin `ERC7984ERC20Wrapper@0.5.3` | Unmodified wrapper for `ConfidentialWBNB` (`cWBNB`, `rate = 10^12`, `decimals = 6`, single-tx `depositAndWrap(to)`) + Zama official `cUSDCMock` (`0xbD87...9e78`) | Verified on Chain 97 (`exact_match`); ghost-bid (`0`-transfer) defense proven |
| **Wrapper Registry Check** | `ConfidentialTokenWrappersRegistry` (`0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`) | Live browser verification via `isConfidentialTokenValid(address)`: `cUSDCMock` returns `true`; `ConfidentialWBNB` honestly labeled as self-deployed OZ v0.5.3 wrapper pending mainnet registration | Live Chain-97 `eth_call` verified |
| **HCU & Depth Envelope** | `BNB_HCU_LIMIT` (`0x7bDfa66E82659de3e47C6bc69E97B82f7142441E`) | Every production call strictly `<= 14.71M HCU` / `<= 3.68M depth` (Chain 97 caps: 20M / 5M); sub-quorum `<3` fast-cancels in `0 HCU`; multi-chunk `claim()` caps (`<=6` full, `<=2` rationed); keeper defers `HCUBlockLimitExceeded` (`0xad251174`) | Verified in `HcuTest`, `ForkTest`, and live 18-order Chain-97 batch |
| **Public Threshold Decryption** | `BNB_KMS_VERIFIER` (`0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`) + Relayer v2 (`/v2/public-decrypt`) | Dynamic `KMSVerifier.getCurrentKmsContextId()` extraData + `FHE.checkSignatures()` on the fixed 6-field batch tuple (`ok, k*, T, buyersRationed, A_p, A_lvl`); zero-wallet live browser re-verification | Verified live on Chain 97 Batches `#3`, `#5`, `#9`, and 18-order stress batch |
| **Browser FHE Client & Worker** | `@zama-fhe/sdk@3.9.2` + `/encrypt.worker.js` | Background idle worker & CRS preload on page load, 24h IndexedDB key cache, **multi-RPC BSC Testnet & Sepolia JSON-validating failover** (`bsc-testnet.bnbchain.org` primary), Multicall3 read batching, 1-day EIP-712 `permitTTL`, `Forget Permits`, strict COOP/COEP + CSP | Verified in Vitest & real headless Chromium CSP E2E (`0` CSP errors) |
| **Dual-Path ACL, 1-Bit Attester & Break-In 2.0** | `BNB_ACL_HOST` (`0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`) | **(1) Per-order immutable** `TwoSidedMarket.disclose(orderId, viewer)` (`<=3` viewers, 8 receipt handles only), **(2) 1-bit uniform-price fill attestation** via `CallbookComplianceAttester` v2 (`0xf880...0FAa`), and **(3) Contract-scoped time-bounded & revocable** `IACL.delegateForUserDecryption()` / `revokeDelegationForUserDecryption()` | Live Chain-97 proofs + **Break-In 2.0** (`docs/BREAKIN.md`: `888/888` sealed handles refused `0` opened, `78/78` public control fields `100%` readable) |
| **Institutional Reconciliation** | Goldsky Turbo Pipelines (`zama.decrypted_transfers` v1.0.0) | Deployment-ready `goldsky/pipeline.yaml` (`chain_id: 97`, `start_at: 149224316`, `cUSDCMock` + `cWBNB`), SQL transforms, PostgreSQL sub-ledger & HMAC SIEM webhook sink templates | Deployment-ready config (zero-fund delegate key model; no hosted stream running on testnet) |
| **Local & Fork FHEVM Testing** | `@fhevm/forge@0.14.2` | 24 consecutive batches (0 dust), 64 fuzz runs + 112 brute-force differential seeds, stateful invariants I1–I13, 5/5 mutation tests killed, Chain-97 fork tests, and **Chain-56 BSC Mainnet fork verification** (`MainnetFork.t.sol` + `DeployBscMainnet.s.sol` against live Zama Chain-56 `ACL v0.5.0` / `FHEVMExecutor v0.6.0` / `KMSVerifier v0.4.0` / `HCULimit v0.5.0` 20M/5M) | 100% pass in local, fork, & `.github/workflows/ci.yml` *(note: Zama has not yet publicly announced BSC Mainnet Relayer access; API key requested via `developer@zama.org`)* |

---

## 2. Cryptographic Privacy Boundaries (All 32 Price Buckets Stay Encrypted)

Unlike batch auctions that decrypt per-tick aggregate demand/supply histograms into plaintext before computing `p*`, Callbook Exchange keeps **all 32 cumulative demand levels (`DL_0..DL_31`) and 32 cumulative supply levels (`SL_0..SL_31`) permanently encrypted as contract-only handles**:

1. **Order Admission (`submitBuy` / `submitSell`)**:
   - Accepts `(externalEuint64 encQ, externalEuint8 encL, bytes inputProof)` validated via `FHE.fromExternal()`.
   - Escrows encrypted principal using OZ `ERC7984.confidentialTransferFrom` and inspects the returned transferred ciphertext (`r.escrow`), ensuring silent zero-transfers cannot forge funded quorum (`r.q = FHE.select(funded, q, 0)`).
   - Evaluates a 5-bit encrypted price multiplexer across all `K = 32` levels in constant shape — producing **0-byte calldata variance** across arbitrary quantities and limit prices.
2. **O(1) 6-Step Bounded Clearing (`clearStep`)**:
   - Executes in 6 fixed steps (`<= 14.71M HCU`) regardless of whether a batch holds 6 orders or 18+ orders.
   - Publishes **only** 6 handles: `(ok, k*, T, buyersRationed, A_p, A_lvl)`. If `< 3` funded orders exist on either side, single-call fast-cancel transitions directly to `REFUNDING` in `0 HCU`, or if `T == 0`, all numeric outputs are masked to `0`.
3. **Exact Zero-Dust Settlement (`settle` + `claim`)**:
   - `settle()` verifies Zama KMS threshold signatures via `FHE.checkSignatures()`.
   - `claim(orderIds[])` computes cumulative-floor exact pro-rata allocation in `euint128` (`0` dust) and emits a fixed **2 ERC-7984 transfers per settled order** (`1` per refund).

---

## 3. Institutional Compliance: Choosing Between `disclose()` and `IACL` Delegation

- Use **`TwoSidedMarket.disclose(orderId, viewer)`** when an individual trader or autonomous AI agent needs to prove a single execution receipt (`limit`, `requested`, `q`, `escrow`, `fill`, `payment`, `refund`) to a human operator or counterparty without exposing any other order or balance.
- Use **`BNB_ACL_HOST.delegateForUserDecryption(delegate, tokenContract, expirationTimestamp)`** paired with **`goldsky/pipeline.yaml`** when an institutional treasury desk wants continuous, automated sub-ledger reconciliation into PostgreSQL or SIEM using a zero-fund delegate key that can be **revoked on-chain at any instant** via `revokeDelegationForUserDecryption(delegate, tokenContract)`.

---

## 4. Static Security Verification (`Slither` + `fhevm-lint`)

See [`docs/STATIC-ANALYSIS.md`](STATIC-ANALYSIS.md) for the complete Slither 0.11.6 triage (`0 Critical / 0 High`) and both upstream `fhevm-lint v1.0.0` (with transparent documentation of 3 false positives caused by `ZamaMultiChainConfig` and `interface IConfidentialToken`) and our CI-enforced 12-rule `contracts/script/fhevm-lint.mjs` (`0 errors`).
