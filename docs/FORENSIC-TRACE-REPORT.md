# Callbook Exchange — On-Chain Forensic Trace & Decryption Boundary Report

> Live BSC Testnet (Chain 97) & BSC Mainnet (Chain 56) transaction-level forensic audit verifying constant-size calldata (`484 B`), uniform event topics, zero gas-size correlation, zero cross-batch ciphertext handle reuse, Zama Relayer v2 + Gateway Chain `10901` decryption boundaries, and real BSC Mainnet extraction grounding.

---

## 1. Executive Summary

| Forensic Property | Verified Scope | Observed Result |
| --- | --- | --- |
| **Order Calldata Size Invariant** | **30/30** `submitBuy` / `submitSell` txs across Batches `#11` (18), `#20` (6), `#22` (6) | **100% identical `484 B`** (`0 B` variance across 20–2,500+ lot sizes and all limit ticks) |
| **Market Event Topic Leakage** | **30/30** order submissions on `TwoSidedMarket` (`0xD0D4…301E`) | Single topic `Submitted(uint256,uint64,address,bool)` (`0x362236df…555c`) — **0 plaintext size/limit fields** |
| **Gas-Size Correlation** | Batch `#11` warm buys (8 txs) & warm sells (8 txs) | Buys: `5,980,185–5,980,213` (`28` gas / `0.0005%` zero-byte variance); Sells: `4,790,930–4,790,954` (`24` gas / `0.0005%`) |
| **Dynamic Calldata Handle Uniqueness** | Batches `#20` & `#22` (10 counterparty txs = 20 handles) | **`20/20` unique raw calldata input handles** (`0` cross-batch reuse) |
| **1-Bit Compliance Attester v2 Logs** | `CallbookComplianceAttester` v2 (`0xf880…0FAa`) | Only `Attested(...)` metadata + 1-bit `ebool` handle; raw `fill`/`limit`/`q` stay `persistAllowed == false` |
| **Zama Relayer v2 Live Rejection** | Random zero-auth EIP-712 probe on Order `#5` (`fill`, `limit`, `q`) | Live `HTTP 400` `not_allowed_on_host_acl` (`ACL check failed for 3 handle(s): check=isAllowed(user <random>)`) |
| **Contract Source Dual-Verification** | 6 deployed contracts + EIP-1167 market clone (Chain 97) | **6/6 Sourcify** (`4 exact_match + 2 match`) + **6/6 BscScan Testnet** (`v0.8.27+commit.40a35a09` + EIP-1167 Proxy) |

---

## 2. Canonical Selectors & Event Topic Map

All selectors and `keccak256` topic hashes below were verified against deployed Chain-97 bytecode (`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`, `0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa`):

| Kind | Signature | 4-Byte Selector / 32-Byte Topic0 | Plaintext Size/Limit Exposed? |
| --- | --- | --- | :---: |
| Function | `submitBuy(bytes32,uint64,bytes32,bytes32,bytes)` | `0x3f56e6cf` | **No** (encrypted `q`, `L`, ZKPoK `proof`) |
| Function | `submitSell(bytes32,uint64,bytes32,bytes32,bytes)` | `0x17b070bd` | **No** (encrypted `q`, `L`, ZKPoK `proof`) |
| Function | `settle(uint64,bytes,bytes)` | `0x396ecb91` | Only 6-field batch clearing tuple (`ok, k*, T, buyersRationed, A_p, A_lvl`) |
| Function | `disclose(uint256,address)` | `0xb6eb2559` | **No** (grants ACL to viewer address only) |
| Function | `proveBestExecution(address,uint256,address)` | `0x73dc5a63` | **No** (computes 1-bit `ebool` in FHE) |
| Function | `proveFillAtLeast(address,uint256,uint64,address)` | `0x7559b791` | Public threshold `minLots` only; raw fill stays encrypted |
| Event | `Submitted(uint256,uint64,address,bool)` | `0x362236df28f0dac1348b2fffac475eae1ff04b1ac7202fb0ae63385ca216555c` | **No** (`id, batch, owner, buy`) |
| Event | `Disclosed(uint256,address)` | `0x75e671575bc44cec04053ed9c3bd92fd2d00fb317fc0364dc4884c4d97ed256a` | **No** (`id, viewer`) |
| Event | `PublicDecryptionVerified(bytes32[],bytes)` | `0xc6366bab028b8d033cb362cfd1f2f3457ef4e92fc738b6788b90d5a7846367a0` | Batch clearing tuple only (verified via KMS) |
| Event | `Reward(address,uint256)` | `0x619caafabdd75649b302ba8419e48cccf64f37f1983ac4727cfb38b57703ffc9` | **No** (`keeper, amount`) |
| Event | `Advanced(uint64,uint8,uint8,uint8)` | `0x6f9a7bd0b49ce5756f088d3b922f6be40a2181e65ebb435b2cec0ea731830157` | **No** (`batch, state, phase, cursor`) |
| Event | `Attested(bytes32,address,uint256,address,address,uint8,uint64,uint64)` | `0xb5c27043a1aa0ea3524e6fe2d298dbd35e73f1b9a8a9130c8b1fcc942f5b19ba` | **No** (no raw size/limit/fill; 1-bit handle stored privately) |

---

## 3. Batch #11 Full Trace (18-Order Multi-Tick Stress Test — `O(1)` 6-Step Clearing)

Batch `#11` settled on BSC Testnet (block `150,177,171`, `k* = 17` / `$603`, `T = 220 lots`, `buyersRationed = true`, `A_p = 165`, `A_lvl = 285`) via 9 buys (20–45 lots across L17–L19) and 9 sells (20–30 lots across L15–L17).

### 3.1 All 18 Order Submission Transactions (`484 B` Calldata Invariant & Gas-Size Independence)

| Order | Side | Plaintext `(q, L)` *(disclosed test input)* | Block | Selector | Calldata | Gas Used | Total Logs | Market Topic0 | Tx Hash |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | --- |
| `#23` | BUY | `25 @ L19 ($609)` | `150176793` | `0x3f56e6cf` | **484 B** | `5,855,874` *(1st buy cold)* | `245` | `Submitted` (`0x3622…555c`) | `0x44809e91be13d6e719f419c6c5202d0d1bd72b6b990c4e149d74564018a0af7b` |
| `#24` | SELL | `30 @ L15 ($597)` | `150176793` | `0x17b070bd` | **484 B** | `4,666,614` *(1st sell cold)* | `171` | `Submitted` (`0x3622…555c`) | `0x82fba3ca8cf7c073ec7a46c7914cdaad50c3a655f2895c7e9d7bbbd0b72fedb8` |
| `#25` | BUY | `30 @ L19 ($609)` | `150176793` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` (`0x3622…555c`) | `0x8eab3363ee81cd64b9346ba8af2825a33f79b16a842956f05714c4e5da4558d6` |
| `#26` | SELL | `20 @ L15 ($597)` | `150176793` | `0x17b070bd` | **484 B** | `4,790,930` | `170` | `Submitted` (`0x3622…555c`) | `0x0efbe3334600738536454b85492f0071b2a3ccd4d35bdab474f2567b583125f0` |
| `#27` | SELL | `25 @ L15 ($597)` | `150176793` | `0x17b070bd` | **484 B** | `4,790,942` | `170` | `Submitted` (`0x3622…555c`) | `0x6bec0b8b17d00d636389200d0f466c6ccb3e1203c85af2362ce579963208a3bc` |
| `#28` | BUY | `20 @ L19 ($609)` | `150176793` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` (`0x3622…555c`) | `0x9699193de5306d61cfb06dd0427e58187f2b3ffe947d9db4f9c39a68b341c792` |
| `#29` | SELL | `25 @ L16 ($600)` | `150176796` | `0x17b070bd` | **484 B** | `4,790,946` | `170` | `Submitted` (`0x3622…555c`) | `0x2de53dd2391e780b474a50b1d09b15bf215f569094c930def0600b7261f86148` |
| `#30` | BUY | `30 @ L18 ($606)` | `150176796` | `0x3f56e6cf` | **484 B** | `5,980,185` | `244` | `Submitted` (`0x3622…555c`) | `0x74e2b4fa18a583f4dc4e9bf8856433ae86e394cf74a3b89ced034ae14671f225` |
| `#31` | SELL | `20 @ L16 ($600)` | `150176796` | `0x17b070bd` | **484 B** | `4,790,942` | `170` | `Submitted` (`0x3622…555c`) | `0xc1f42e8bc16f446a731be0a4778930d8c7a0ae4c623fc0d0c9202c127728a2e7` |
| `#32` | SELL | `25 @ L16 ($600)` | `150176796` | `0x17b070bd` | **484 B** | `4,790,942` | `170` | `Submitted` (`0x3622…555c`) | `0x7a7666cd9dae590c783d30eb355d4e9e34ea905834d5e65109a2c0b0b51574c7` |
| `#33` | BUY | `25 @ L18 ($606)` | `150176796` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` (`0x3622…555c`) | `0x1122f805a8dc4ecdc5da5dd0c16c51c1fba9379476f12318d80c39e95eb5d3d1` |
| `#34` | BUY | `35 @ L18 ($606)` | `150176805` | `0x3f56e6cf` | **484 B** | `5,980,189` | `244` | `Submitted` (`0x3622…555c`) | `0x8d48fc2e2e974f2e45149daadc17d6fa2b106ee222b457c67745ecf624231243` |
| `#35` | SELL | `30 @ L17 ($603)` | `150176806` | `0x17b070bd` | **484 B** | `4,790,946` | `170` | `Submitted` (`0x3622…555c`) | `0x8ab062d3746f8217d67464b534cdfc91bd0ca1faf6c9951e1a93b272ce5abbe4` |
| `#36` | SELL | `20 @ L17 ($603)` | `150176806` | `0x17b070bd` | **484 B** | `4,790,954` | `170` | `Submitted` (`0x3622…555c`) | `0xe3aace27c220bb377a9da15dd52ffd8c682739c1f47934ace1ae43aaaa650f98` |
| `#37` | BUY | `40 @ L17 ($603)` | `150176806` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` (`0x3622…555c`) | `0x9b82d03c9e1a4dd4a7dfedc3bb15ae10c4f09854de0d663ddd03d2b610d7a2eb` |
| `#38` | BUY | `35 @ L17 ($603)` | `150176806` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` (`0x3622…555c`) | `0x71abed23c654b1e622d8514e243a9458fdc976bcba9c0d69f1b5c2333b6522ba` |
| `#39` | SELL | `25 @ L17 ($603)` | `150176807` | `0x17b070bd` | **484 B** | `4,790,946` | `170` | `Submitted` (`0x3622…555c`) | `0x4b27f3aabf827f02db46f8cf49027e2f97352574264a10d6ad34264ac066925a` |
| `#40` | BUY | `45 @ L17 ($603)` | `150176808` | `0x3f56e6cf` | **484 B** | `5,980,213` | `244` | `Submitted` (`0x3622…555c`) | `0x2970bc05f35579a4130452fad775c22c7a41622cbab19441ef61250ff47bc064` |

- **Clearing & Settlement (`O(1)` 6 `clearStep`s + KMS `settle` + 7 HCU-Safe Claim Chunks)**:
  - `clearStep` (6 txs): `0xa983be06…ba41`, `0x79b2636a…3749`, `0x4e13099c…33b1`, `0x99835162…609c`, `0x131b455f…3c11`, `0x6c88118b…1d6e`.
  - `settle`: `0xc94acaea8e0317dae4758dc8e6741ce1f64d5a54781a7ea979832873e28fad5a` (`441,745` gas, block `150177171`).
  - `claim` (7 chunks, fixed 2 ERC-7984 encrypted transfers per settled order): `[24,26,27,29,31,32]` (`0xb9ac0ab5…a289`), `[35,36,39]` (`0x9316a989…bab0`), `[23,25]` (`0x41de568b…07ee`), `[28,30]` (`0x82c36017…a024`), `[33,34]` (`0xed35c18e…e055`), `[37,38]` (`0x2564db37…6f9b`), `[40]` (`0xa26d972f…d024`).

---

## 4. Batches #20 & #22 Full Trace (v6 CSPRNG Dynamic Counterparties — `20/20` Unique Calldata Handles)

Batches `#20` (`T = 2,623`, `k* = 15` / `$603`, Order `#59` `+$15/BNB`) and `#22` (`T = 1,387`, `k* = 17` / `$609`, Order `#65` `+$6/BNB`) verify that every order submission emits constant `484 B` calldata with **zero cross-batch raw calldata input-handle reuse (`20/20` unique)**, and identical `868 B` `settle()` payloads.

### 4.1 Batch #20 (`151458934..151459190`)

| Role | Block | Selector | Calldata | Gas Used | Total Logs | Target Topics | Tx Hash |
| --- | :---: | :---: | :---: | :---: | :---: | --- | --- |
| Order `#59` (Separate Test Wallet — Ours, BUY) | `151458934` | `0x3f56e6cf` | **484 B** | `5,855,898` | `245` | `Submitted` | `0x410b4f1917bd7e02dc14ee364d5c0871b5fb8f566bf07124491a72c8301f6ad2` |
| Dynamic MM Counterparty Buy #1 | `151458938` | `0x3f56e6cf` | **484 B** | `5,980,201` | `244` | `Submitted` | `0xb4a96d2b724e6c084d77c6b4e73f24e74a32583f637063c66f5be7c2245668af` |
| Dynamic MM Counterparty Buy #2 | `151458938` | `0x3f56e6cf` | **484 B** | `5,980,197` | `244` | `Submitted` | `0x4b8722c5b6dc887300fe581adb5ae5e7dffbffa5dacd814070c98d00c2cbfb84` |
| Dynamic MM Counterparty Sell #1 | `151458938` | `0x17b070bd` | **484 B** | `4,666,602` | `171` | `Submitted` | `0x05831a9f77e9ecaf1963d56a35f8b58b6ec085abf9931f7244634fb1d667370d` |
| Dynamic MM Counterparty Sell #2 | `151458938` | `0x17b070bd` | **484 B** | `4,790,954` | `170` | `Submitted` | `0x373aa02e4554c6008d5ca4249aa006acc488f4332c581b8623ac76a1be48f278` |
| Dynamic MM Counterparty Sell #3 | `151458938` | `0x17b070bd` | **484 B** | `4,790,942` | `170` | `Submitted` | `0x36408ddb46eb97b4a560021f4d4a25f9aec5ef44239804e196cdbc25ada31dd7` |
| `settle(20, cleartexts, kmsProof)` | `151459190` | `0x396ecb91` | **868 B** | `441,745` | `3` | `PublicDecryptionVerified`, `Reward`, `Advanced` | `0x3d6b467eff7d77e7ffdcc882d3cec4de8eceac827b6709d3203ce8e2f211415d` |

### 4.2 Batch #22 (`151459478..151459749`)

| Role | Block | Selector | Calldata | Gas Used | Total Logs | Target Topics | Tx Hash |
| --- | :---: | :---: | :---: | :---: | :---: | --- | --- |
| Order `#65` (Separate Test Wallet — Ours, BUY) | `151459478` | `0x3f56e6cf` | **484 B** | `5,855,886` | `245` | `Submitted` | `0x097a258844c9779694aa2ded6d54d9de87cae69aa10f86a52b57e4da94f3ac94` |
| Dynamic MM Counterparty Buy #1 | `151459485` | `0x3f56e6cf` | **484 B** | `5,980,189` | `244` | `Submitted` | `0x93500a7b453d16de21196f1f8ca95f92fd674a4f7cbe22c6e9ade5c546d5004a` |
| Dynamic MM Counterparty Buy #2 | `151459485` | `0x3f56e6cf` | **484 B** | `5,980,209` | `244` | `Submitted` | `0x4670c989bcad7788c17b4de7706193515019df19c22f178a8c3aee4b41ec5c4a` |
| Dynamic MM Counterparty Sell #1 | `151459485` | `0x17b070bd` | **484 B** | `4,790,954` | `170` | `Submitted` | `0xbefb605538bcab529c93a62020a0bbcde1b169f9883e335c39cd4fb11eb6e48b` |
| Dynamic MM Counterparty Sell #2 | `151459485` | `0x17b070bd` | **484 B** | `4,790,954` | `170` | `Submitted` | `0x4bdbc96a166b28879fba38cda379b42c7f730c71a46834628e8a0be4e944fdcd` |
| Dynamic MM Counterparty Sell #3 | `151459484` | `0x17b070bd` | **484 B** | `4,666,642` | `171` | `Submitted` | `0x263db33fc9ea9b778614a0b12bbd2540e13c67966bc86fffdfb30fa63377199f` |
| `settle(22, cleartexts, kmsProof)` | `151459749` | `0x396ecb91` | **868 B** | `441,733` | `3` | `PublicDecryptionVerified`, `Reward`, `Advanced` | `0xc2ee3ffbb00fd10f0a6aa9425e8ba5cbac0a3e2412bb3da8cd9353198b2e627a` |

---

## 5. `CallbookComplianceAttester` v2 Full Trace (`0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa`)

Deployed bound to immutable `MARKET = 0xD0D4DEa970Ff4a908A964d094aCf84D79840301E` (`deployTx: 0xe09132c959c72ed7bb5bff7fa912b3bee5999c1cbc25af711ed361b5506b0b40`, block `151,590,056`, Sourcify `exact_match` + BscScan Testnet verified):

| Step | Block | Selector | Calldata | Gas Used | Target Topic0 | Tx Hash |
| --- | :---: | :---: | :---: | :---: | --- | --- |
| `TwoSidedMarket.disclose(5, attesterV2)` | `151590250` | `0xb6eb2559` | `68 B` | `410,991` | `Disclosed` (`0x75e6…256a`) | `0x2b3ca36bca857a2adcdc6133578837008d229d3baf71a6ed024cd3e680b001c3` |
| `proveBestExecution(MARKET, 5, verifier)` | `151590254` | `0x73dc5a63` | `100 B` | `459,966` | `Attested` (`0xb5c2…19ba`) | `0x62e568e56bea0455b4ac5f0a3b6e6f7fe0f1ae9643382c6e3795783405753a52` |
| `proveFillAtLeast(MARKET, 5, 50, verifier)` | `151590258` | `0x7559b791` | `132 B` | `403,326` | `Attested` (`0xb5c2…19ba`) | `0x00cbe97fd951ca0b574f7aabc8cbd4b1aa4916292982ac7565bf3e8d747f25ae` |

- **Negative Enforcement**: Passing any spoofed contract address to `proveBestExecution` or `proveFillAtLeast` reverts immediately with `InvalidMarket()` (`0x9db8d5b1`) before reading any receipt handle.
- **1-Bit ACL Isolation**: Zero-fund verifier (`0x5Ac19BEb5Ec23Aa3D02c1cdd940146827245aFA6`) decrypted both 1-bit `ebool` handles (`0x076c…610000` and `0x0a0c…610000`) to `true` in `6,528 ms`, while `BNB_ACL_HOST.persistAllowed` on Order `#5`'s raw `fill` (`0x08d9…610500`) and `limit` (`0x30d9…610200`) remained strictly `false`.

---

## 6. Zama Relayer v2 & Gateway Chain `10901` Decryption Boundary

### 6.1 Live Unauthorized Relayer v2 Break-In Trace (Reproducible in 1 Click on `callbook.sidecoo.com`)

Sending a genuinely signed EIP-712 `UserDecryptRequestVerification` permit (Gateway Chain `10901`, `verifyingContract = 0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478`) from a freshly generated zero-authorization wallet (`0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20`) directly to `POST https://relayer.testnet.zama.org/v2/user-decrypt` for Order `#5`'s three encrypted handles (`fill`, `limit`, `q`):

- **On-chain `BNB_ACL_HOST.persistAllowed()` (`0x9Adac873…ac36`)**: returned `false` on all 3 handles (`fill`, `limit`, `q`).
- **Zama Relayer v2 Response** (`1,429 ms`, `HTTP 400`, `jobId = e6d3c252-10e4-4f49-96c4-73738219af60`, `requestId = b44f33df-6a13-4946-80a2-f3cd218735a2`):
  ```json
  {
    "status": "failed",
    "error": {
      "label": "not_allowed_on_host_acl",
      "message": "Not allowed on host ACL: ACL check failed for 3 handle(s): handle=0x08d993163bb6d516b97db6d4ae966361be3d10da76ff00000000000000610500 check=isAllowed(user 0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20), handle=0x30d9aea33b2077bb9178d6a9cda13e868e139cd49dff00000000000000610200 check=isAllowed(user 0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20), handle=0x099f0050b50a357390cc6c3c2e41e42ef634ef9fa8ff00000000000000610500 check=isAllowed(user 0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20)"
    }
  }
  ```

### 6.2 Honest Gateway Chain `10901` Metadata Boundary

When an **authorized** trader executes EIP-712 `userDecrypt`, Zama's Gateway (Chain `10901`) logs the decryption requester's `userAddress` and target ciphertext handles (never plaintexts). Callbook documents this openly in [`THREAT-MODEL.md`](../THREAT-MODEL.md) and supports native mitigation via `TwoSidedMarket.disclose(orderId, ephemeralViewer)`: traders can delegate decryption rights for a single order to a disposable zero-fund viewing key so Gateway decryption logs are unlinked from their primary trading address.

---

## 7. Real BSC Mainnet PancakeSwap V2 Sandwich Grounding (Chain 56, Block `139,925,428`)

Verified directly via BSC Mainnet read-only RPC (`Swap` + `Sync` receipt logs on official PancakeSwap V2 Factory `0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73`, pair `GOAT / WBNB` `0xd2fffd0d71a14f4294a7aefcf9fd5649628bb8e9`, timestamp `2026-12-17T18:59:55Z`):

| Leg | Tx Index | Actor / Vault | Action | BscScan Mainnet Tx |
| --- | :---: | --- | --- | --- |
| **1. Frontrun** | `4` | Attacker vault `0x36ac…b3ba` | Buys `6,305,118.84 GOAT` with `0.833344 WBNB` across 2 legs right ahead of victim | [`0xc452434f…ae416`](https://bscscan.com/tx/0xc452434fa8b48101b392c993053d6dbf0d679e24e7a03398a06718a7f00ae416) |
| **2. Victim** | `5` | `0xae76…b93a` | Swaps `0.288691 WBNB` -> receives `2,075,425.67 GOAT` instead of no-frontrun fair `2,239,076.18 GOAT` | [`0xaab2647f…ce4c6`](https://bscscan.com/tx/0xaab2647ffc5e3a912e6545607ce6ee6d0e6d2bfc598aa7b3f936e37097bce4c6) |
| **3. Backrun** | `6` | Attacker vault `0x36ac…b3ba` | Dumps `6,179,636.63 GOAT` back into pool for `0.834256 WBNB` | [`0x68187c6c…7de0`](https://bscscan.com/tx/0x68187c6cc817dfb81205440d124d2a36a8dc8dd87c1d4405ebb706301a1b7de0) |

- **Exact Constant-Product Verification (`0` wei residual on `amountIn * 9975 * reserveOut / (reserveIn * 10000 + amountIn * 9975)`)**:
  - Pre-frontrun pool reserves: `168,436,958.10 GOAT` / `21.374823 WBNB`
  - Victim output shortfall: **`-730.9 bps`** (`+788.5 bps` worse effective execution price, **`0.021100 WBNB`** lost on a `0.288691 WBNB` swap)
- **Additional Consecutive Case Verified (`0` wei residual)**: Block `139,983,394` (`txIndex 1 -> 2 -> 3`, pair `0x64bc…b165`, same attacker vault `0x36ac…b3ba`): victim `0.681523 WBNB` swap suffered **`-697.1 bps`** output shortfall (`+749.3 bps` worse execution price, `0.047509 WBNB` lost).

---

## 8. Dual Source Verification & Operational Fuel Snapshot (`2026-12-31 UTC`)

### 8.1 Dual Verification Matrix (6/6 Sourcify + 6/6 BscScan Testnet)

| Contract | Address (Chain 97) | Sourcify | BscScan Testnet (`v0.8.27+commit.40a35a09`) |
| --- | --- | :---: | :---: |
| `TwoSidedMarket` *(EIP-1167 Clone)* | `0xD0D4DEa970Ff4a908A964d094aCf84D79840301E` | Verified clone (`impl` `match`) | Verified Proxy (`Proxy=2 -> 0x2203…6164`) |
| `CallbookComplianceAttester` *(v2)* | `0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa` | `exact_match` | Verified (`424,241 B` std-JSON) |
| `ConfidentialWBNB` (`cWBNB`) | `0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4` | `exact_match` | Verified (`498,537 B` std-JSON) |
| `MarketFactory` | `0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c` | `match` | Verified (`457,905 B` std-JSON) |
| `TwoSidedMarket` *(Impl)* | `0x220384A170F31625e7f71b04F8514F1bE5386164` | `match` | Verified (`430,420 B` std-JSON) |
| `Clearing` Library | `0x4A8535B6B889F232a15049FE550B79c085032494` | `exact_match` | Verified (`388,357 B` std-JSON) |
| `Orders` Library | `0x2F5E5eC0241a5269a1DAA32423005858BE58d912` | `exact_match` | Verified (`397,480 B` std-JSON) |

### 8.2 Live Infrastructure & Fuel Health (`2026-12-31T02:37Z`)

- **Guest Gas Faucet (`https://callbook-faucet.sidecoo.com/health`)**: `HTTP 200`, `available: true`, `balanceTbnb: 0.028994`, `dripAmountTbnb: 0.002`, `maxIpDripsPerHour: 4`.
- **Autonomous Keeper (Phoenix `9197/health`)**: `HTTP 200`, `state: ok`, `rss_mb: 67` (`< 128 MB` cap), `total_settled: 9`, `total_aborted: 0`, `total_claims: 66`, `keeper_tbnb: 0.018977` (`min_fuel_tbnb: 0.003`).
- **Dynamic CSPRNG Demo MM (Phoenix `9197/health`)**: `state: ok`, `mode: csprng-dynamic-per-batch-v6`, `operators_ok: true`, `receipt_confirmed: true`, `queued_fresh_pools: 2`, all 6 side-separated wallets funded (`demo-buyer-1`: `0.015856`, `demo-buyer-2`: `0.013888`, `demo-buyer-3`: `0.013324`, `demo-seller-1`: `0.014738`, `demo-seller-2`: `0.017722`, `demo-seller-3`: `0.017606` tBNB).
