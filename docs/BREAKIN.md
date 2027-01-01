# Callbook Exchange — Break-In 2.0: Exhaustive Full-Market Ciphertext Audit (`Chain 97`)

> Reproducible read-only audit run via `npm run break-in:all` (`scripts/break-in-all.mjs`) on **2027-01-01T13:41:27.243Z** at BSC Testnet Block **`#151,886,146`** against immutable `TwoSidedMarket` (`0xD0D4DEa970Ff4a908A964d094aCf84D79840301E`), Zama `BNB_ACL_HOST` (`0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`), and live Zama Relayer v2 (`https://relayer.testnet.zama.org`).

## Headline Verdict

| Probe Population | Total Probed | Opened by Zero-Auth Attacker | Expected | Result |
| --- | ---: | ---: | --- | :---: |
| **Sealed Order Ciphertexts (Unique Handles, Orders #0–#94)** | **888** (950 non-zero slots) | **0** (`BNB_ACL_HOST`: 0 · Relayer v2: 0) | `0` opened (`HTTP 400 not_allowed_on_host_acl`) | **PASS (100% DENIED)** |
| **Public Control Group (Settled Batch Clearing Fields)** | **78** (13 settled batches × 6 fields) | **78/78 readable** (100% bit-exact) | `100%` public KMS decryptable | **PASS (ENDPOINT LIVE)** |

**Why the Control Group Matters**: Refusing an attack only proves confidentiality if the exact same ACL host and Zama Relayer v2 endpoint genuinely decrypt authorized public handles in the same run. Here, **100% (`78/78`)** of the 6-field settled batch tuples (`ok, k*, T, buyersRationed, A_p, A_lvl`) returned live KMS signatures matching on-chain `result(batchId)` bit-for-bit, while **100% (`888/888`)** of individual sealed order ciphertexts returned explicit `HTTP 400 not_allowed_on_host_acl` for a fresh random zero-authorization wallet (`0x0362F022A30dEb248bE45c67201454A4A125703e`).

## 1. Sealed Ciphertext Population Breakdown (`Orders #0–#94`)

| Receipt Field | Non-Zero Sealed Slots |
| --- | ---: |
| `receipt.limit` | 95 |
| `receipt.requested` | 95 |
| `receipt.q` | 95 |
| `receipt.need` | 95 |
| `receipt.escrow` | 95 |
| `receipt.fill` | 95 |
| `receipt.payment` | 95 |
| `receipt.refund` | 95 |
| `receipt.baseDebt` | 95 |
| `receipt.quoteDebt` | 95 |
| **Total Non-Zero Slots** | **950** |
| **Unique Sealed Handles Probed (ACL + Relayer v2)** | **888** |

## 2. Live Zama Relayer v2 `/v2/user-decrypt` Chunk Transcript

Ephemeral zero-authorization attacker wallet `0x0362F022A30dEb248bE45c67201454A4A125703e` signed a genuine Gateway Chain-10901 EIP-712 `UserDecryptRequestVerification` permit (`verifyingContract: 0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478`) and submitted every unique sealed handle in 18 batches:

| Chunk | Orders Range | Handles | HTTP Status | Verbatim Relayer Label | Relayer `jobId` | Latency |
| ---: | --- | ---: | :---: | --- | --- | ---: |
| 1 | #0–#5 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `3039fd2f-3ab1-4064-9d51-bd3c6d7059b8` | 2034 ms |
| 2 | #5–#11 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `d2104975-de47-448a-8987-72d998eb5e86` | 1228 ms |
| 3 | #11–#17 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `b3b54760-b580-42fe-8f36-7157e933eaba` | 1285 ms |
| 4 | #17–#22 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `66d6909b-8399-45c2-88d0-a1e826b2c416` | 1191 ms |
| 5 | #22–#27 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `59b1d844-6624-497e-ab76-62c6985a58b7` | 1236 ms |
| 6 | #27–#33 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `0ef90a4e-1713-442e-aad1-439c6380962e` | 1154 ms |
| 7 | #33–#38 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `b5bdb21d-ea78-440d-8563-8ad1188668e5` | 1144 ms |
| 8 | #38–#43 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `2df0018e-b5b6-45d4-b31f-aa7a30eda4a6` | 1136 ms |
| 9 | #43–#48 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `f4ecb684-ab95-4521-8ee3-c545c2e739ad` | 1170 ms |
| 10 | #48–#54 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `063f7aae-71f2-4522-9d8f-bd37283ac774` | 1142 ms |
| 11 | #54–#59 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `8adb3e38-9209-47a4-ac3b-5ae05639264b` | 1192 ms |
| 12 | #59–#64 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `bad7afec-dae7-44ea-9b60-bdc3efa13a71` | 1141 ms |
| 13 | #64–#69 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `0b75f998-260e-4c2a-80ef-17a73affdb4c` | 1149 ms |
| 14 | #69–#75 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `85c84267-daac-44b7-bd4b-79297c034d57` | 1218 ms |
| 15 | #75–#80 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `62753153-3cba-4249-b51f-791a1a1a721a` | 1156 ms |
| 16 | #80–#85 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `0a465d52-83a6-44b7-bb11-0d762d95dd25` | 1163 ms |
| 17 | #85–#90 | 50 | `HTTP 400` | `not_allowed_on_host_acl` | `5eb7ad6d-cfbe-4851-9dd4-4f2d67725f99` | 1145 ms |
| 18 | #90–#94 | 38 | `HTTP 400` | `not_allowed_on_host_acl` | `ddbd100d-5c17-4c89-b383-89b808bcf57d` | 1152 ms |

## 3. Positive Control Group — Live Zama Relayer v2 `/v2/public-decrypt` (All Settled Batches)

All 13 settled batches (78 published handles) verified `BNB_ACL_HOST.isAllowedForDecryption() == true` (78/78) and decrypted live via `POST /v2/public-decrypt`:

| Batch | Fields | Clearing Tick `k*` | Matched Volume `T` | Rationing Tuple `(A_p, A_lvl)` | KMS Match | Latency |
| ---: | :---: | ---: | ---: | --- | :---: | ---: |
| #3 | 6/6 | L17 | 370 lots | `(220, 370)` | **EXACT** | 1296 ms |
| #5 | 6/6 | L18 | 289 lots | `(0, 447)` | **EXACT** | 1467 ms |
| #9 | 6/6 | L16 | 170 lots | `(130, 220)` | **EXACT** | 1340 ms |
| #11 | 6/6 | L17 | 220 lots | `(165, 285)` | **EXACT** | 1317 ms |
| #13 | 6/6 | L18 | 10,200 lots | `(6800, 10200)` | **EXACT** | 1266 ms |
| #15 | 6/6 | L18 | 10,500 lots | `(7000, 10500)` | **EXACT** | 1274 ms |
| #17 | 6/6 | L14 | 10,200 lots | `(6800, 10200)` | **EXACT** | 1269 ms |
| #20 | 6/6 | L15 | 2,623 lots | `(2168, 4550)` | **EXACT** | 1267 ms |
| #22 | 6/6 | L17 | 1,387 lots | `(1095, 2686)` | **EXACT** | 1356 ms |
| #24 | 6/6 | L16 | 2,301 lots | `(2073, 4275)` | **EXACT** | 1304 ms |
| #26 | 6/6 | L16 | 3,658 lots | `(2457, 6076)` | **EXACT** | 1318 ms |
| #28 | 6/6 | L17 | 3,717 lots | `(2583, 4511)` | **EXACT** | 1302 ms |
| #30 | 6/6 | L16 | 3,033 lots | `(1389, 3403)` | **EXACT** | 1372 ms |

## 4. Reproduce Yourself (Zero Wallet, Zero Gas)

```sh
npm run break-in:all
```

Machine-readable transcript: [`docs/live-v7-breakin-all-chain97.json`](live-v7-breakin-all-chain97.json).
