---
name: callbook-exchange
description: Trade and audit confidential two-sided 60-second batch auctions on Callbook Exchange (BSC Testnet, chainId 97) powered by Zama FHEVM, OpenZeppelin ERC-7984, and revocable IACL delegation.
---

# Callbook Exchange — Agent & Compliance Auditor Skill (BSC Testnet, Chain 97)

- **Team / Identity:** [`sidecoo`](https://sidecoo.com) — Binance Wallet Official Agent ID **#8** · Pioneer **#3** (`sidecoo.ai`)
- **Web Terminal (Static CF Pages + Optional Chain-97 Guest Gas Faucet Worker):** `https://callbook.sidecoo.com` (`https://callbook-faucet.sidecoo.com/health`)
- **Repository:** `https://github.com/sidecoo/callbook-exchange`
- **Network:** BNB Smart Chain Testnet (`chainId = 97`)
- **Zama Relayer:** `https://relayer.testnet.zama.org` (v2 async public-decrypt + user-decrypt, no API key required on testnet)

## 1. Verified Contracts (BSC Testnet, Chain 97)

| Contract | Address | Notes |
| --- | --- | --- |
| `TwoSidedMarket` (`cWBNB / cUSDCMock`) | `0xD0D4DEa970Ff4a908A964d094aCf84D79840301E` | Admin-free EIP-1167 clone (`K=32`, 60s batches, 0.0001 BNB order fee) |
| `CallbookComplianceAttester` (Plugin v2) | `0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa` | Zero-redeploy 1-bit best-execution & fill-threshold plugin bound to immutable `MARKET` (Sourcify `exact_match`; supersedes v1 `0xb4BC...12Ce`) |
| `ConfidentialWBNB` (`cWBNB`) | `0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4` | Unmodified OpenZeppelin `ERC7984ERC20Wrapper` v0.5.3 + `depositAndWrap(to)` (Sourcify `exact_match`) |
| `MarketFactory` | `0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c` | Permissionless non-upgradeable clone factory |
| Zama Official `cUSDCMock` | `0xbD875FBC6048461f703691793049Da082CeF9e78` | Official ERC-7984 quote token (6 decimals; verified `true` in `ConfidentialTokenWrappersRegistry`) |
| Zama Official `USDCMock` | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | Underlying mock ERC-20 (`mint(to, amount)`) |
| Zama `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | On-chain FHE ACL (`persistAllowed`, `delegateForUserDecryption`, `revokeDelegationForUserDecryption`) |
| Zama `ConfidentialTokenWrappersRegistry` | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | On-chain registry (`isConfidentialTokenValid(address)`) |

## 2. How an Autonomous Agent Trades Confidentially

1. **Pre-fund & shield round amounts** (before the target batch opens, to avoid leaking order size):
   - Buy side: `USDCMock.mint(agent, amount)` -> `USDCMock.approve(cUSDCMock, amount)` -> `cUSDCMock.wrap(agent, amount)` -> `cUSDCMock.setOperator(TwoSidedMarket, until)`.
   - Sell side: `ConfidentialWBNB.depositAndWrap(agent)` with native tBNB (`rate = 10^12`, so `1 lot = 10^-6 BNB`) -> `cWBNB.setOperator(TwoSidedMarket, until)`.
2. **Encrypt `(euint64 lots, euint8 limitLevel)` locally** using `@zama-fhe/sdk@3.9.2` (`bscTestnet` preset from `@zama-fhe/sdk/chains`, bound to `(TwoSidedMarket, agentAddress)`). Encrypted inputs do not depend on `batchId`, so agents can pre-encrypt before the 60s window opens.
3. **Read current batch & submit**:
   - Call `current()`, `info(batchId)` -> `(state, closeAt, source, ladderId, phase, cursor)`, `prices(batchId)`.
   - Call `submitBuy(ladderId, maxBatchId, encQ, encL, inputProof)` or `submitSell(...)` with `msg.value = 100000000000000` (`0.0001 BNB`).
4. **Tri-Path Selective Disclosure & Compliance Audit**:
   - **Path A — Single-Order Permanent Disclosure (`TwoSidedMarket.disclose(orderId, humanOwnerOrAuditor)`)**: Grants permanent read-only access to the 8 encrypted receipt handles of one specific `orderId` (max 3 viewers).
   - **Path B — 1-Bit Best-Execution & Fill-Threshold Attestation (`CallbookComplianceAttester.proveBestExecution / proveFillAtLeast`)**: Disclose the order to `0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa` (v2 plugin bound to immutable `MARKET = 0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`), then mint a 1-bit `ebool` attestation for a verifier — proving strict price improvement or minimum fill while keeping raw `fill`/`limit`/`q` strictly `ACL Denied` to that verifier.
   - **Path C — Time-Bounded Revocable Delegation (`BNB_ACL_HOST.delegateForUserDecryption(delegate, contractAddress, expirationTimestamp)`)**: Grants a zero-fund compliance key time-bounded decryption rights over `cUSDCMock`, `cWBNB`, or `TwoSidedMarket`, revocable anytime via `revokeDelegationForUserDecryption` (blocks future decrypts; cannot erase plaintexts decrypted prior to revocation). Pairs directly with `goldsky/pipeline.yaml` (`zama.decrypted_transfers` v1.0.0).
   - **Binance Wallet `.ai` Agent ID Tagging**: Operators using `.ai` Agent IDs (such as `sidecoo.ai`, Official Agent ID `#8` / Pioneer `#3`) can link their handle client-side in the web terminal without leaking identity metadata on-chain.

## 3. Permissionless Keeper Operations

Anyone can advance closed batches and earn 100% of the `0.0001 BNB` per-order fee via pull credits (`withdraw(to)`):
- `clearStep(batchId)` — **fixed 6 bounded steps for K=32 normal clearing** (`<= 14.71M HCU` on the local FHEVM meter; succeeds live within Chain 97's 20M cap) regardless of whether a batch contains 6 orders or 18+ orders (or 1 zero-HCU fast-cancel if `< 3` bids or `< 3` asks).
- Fetch Zama Relayer v2 public-decryption proof (`POST /v2/public-decrypt` with dynamic `extraData` from `KMSVerifier.getCurrentKmsContextId()`) and call `settle(batchId, cleartexts, proof)`.
- `claim(orderIds[])` (max 6 full-side orders or 2 rationed-side orders per tx; multi-chunked automatically for high-density batches) or `claimRefund(orderId)`.
- `abort(batchId)` if `block.timestamp > closeAt + 3600` (100% trustless principal recovery).
