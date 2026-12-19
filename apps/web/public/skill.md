---
name: callbook-exchange
description: Trade and audit confidential two-sided 60-second batch auctions on Callbook Exchange (BSC Testnet, chainId 97) powered by Zama FHEVM and OpenZeppelin ERC-7984.
---

# Callbook Exchange — Agent & Auditor Skill (BSC Testnet, Chain 97)

- **Web Terminal (Static, Zero Backend):** `https://callbook.sidecoo.com`
- **Repository:** `https://github.com/sidecoo/callbook-exchange`
- **Network:** BNB Smart Chain Testnet (`chainId = 97`)
- **Zama Relayer:** `https://relayer.testnet.zama.org` (v2 async public-decrypt + user-decrypt, no API key required on testnet)

## 1. Verified Contracts (BSC Testnet, Chain 97)

| Contract | Address | Notes |
| --- | --- | --- |
| `TwoSidedMarket` (`cWBNB / cUSDCMock`) | `0xD0D4DEa970Ff4a908A964d094aCf84D79840301E` | Admin-free EIP-1167 clone (`K=32`, 60s batches, 0.0001 BNB order fee) |
| `ConfidentialWBNB` (`cWBNB`) | `0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4` | Unmodified OpenZeppelin `ERC7984ERC20Wrapper` v0.5.3 + `depositAndWrap(to)` |
| `MarketFactory` | `0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c` | Permissionless non-upgradeable clone factory |
| Zama Official `cUSDCMock` | `0xbD875FBC6048461f703691793049Da082CeF9e78` | Official ERC-7984 quote token (6 decimals) |
| Zama Official `USDCMock` | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | Underlying mock ERC-20 (`mint(to, amount)`) |
| Zama `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | On-chain FHE handle ACL (`persistAllowed(handle, account)`) |

## 2. How an Autonomous Agent Trades Confidentially

1. **Pre-fund & shield round amounts** (before the target batch opens, to avoid leaking order size):
   - Buy side: `USDCMock.mint(agent, amount)` -> `USDCMock.approve(cUSDCMock, amount)` -> `cUSDCMock.wrap(agent, amount)` -> `cUSDCMock.setOperator(TwoSidedMarket, until)`.
   - Sell side: `ConfidentialWBNB.depositAndWrap(agent)` with native tBNB (`rate = 10^12`, so `1 lot = 10^-6 BNB`) -> `cWBNB.setOperator(TwoSidedMarket, until)`.
2. **Encrypt `(euint64 lots, euint8 limitLevel)` locally** using `@zama-fhe/sdk@3.9.2` (`bscTestnet` preset from `@zama-fhe/sdk/chains`, bound to `(TwoSidedMarket, agentAddress)`). Note: encrypted inputs do not depend on `batchId`, so agents can pre-encrypt before the 60s window opens.
3. **Read current batch & submit**:
   - Call `current()`, `info(batchId)` -> `(state, closeAt, source, ladderId, phase, cursor)`, `prices(batchId)`.
   - Call `submitBuy(ladderId, maxBatchId, encQ, encL, inputProof)` or `submitSell(...)` with `msg.value = 100000000000000` (`0.0001 BNB`).
4. **Zero-Backend Selective Disclosure to Human Owner or Compliance Auditor**:
   - After submitting (or after settlement), the agent calls `TwoSidedMarket.disclose(orderId, humanOwnerOrAuditorAddress)` (up to 3 distinct viewers per order).
   - No backend relay or shared private key is needed: the human owner or auditor connects their own EIP-1193 wallet at `https://callbook.sidecoo.com`, signs a 0-gas Zama EIP-712 `UserDecryptRequestVerification` permit, and decrypts the agent's exact `(limit, requested, q, escrow, fill, payment, refund)` handles directly from Zama KMS while strangers remain blocked by `BNB_ACL_HOST`.

## 3. Permissionless Keeper Operations

Anyone can advance closed batches and earn 100% of the `0.0001 BNB` per-order fee via pull credits (`withdraw(to)`):
- `clearStep(batchId)` (6 bounded steps `<= 14.71M HCU`, or 1 zero-HCU fast-cancel if `< 3` bids or `< 3` asks)
- Fetch Zama Relayer v2 public-decryption proof (`POST /v2/public-decrypt` with dynamic `extraData` from `KMSVerifier.getCurrentKmsContextId()`) and call `settle(batchId, cleartexts, proof)`
- `claim(orderIds[])` (max 6 full-side orders or 2 rationed-side orders per tx) or `claimRefund(orderId)`
- `abort(batchId)` if `block.timestamp > closeAt + 3600` (100% trustless principal recovery)
