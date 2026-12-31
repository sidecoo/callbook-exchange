# Callbook Exchange — Academic Foundations & Peer Architecture Comparison

Moved out of `README.md` to keep the main repository front page concise and product-first while preserving full technical references and empirical BSC measurements.

## 1. Execution Architecture Comparison

| Execution Architecture | Price Discovery | Orderbook Confidentiality | Trust & Liveness | Academic / Security Basis |
| --- | --- | --- | --- | --- |
| **Callbook Exchange** *(Two-Sided FHE Price-Ladder Batch Auction)* | Endogenous uniform clearing price `p*` maximizing encrypted volume across 32 ticks (`0.5%/tick`) with rolling anchor updates (`volume >= 10,000 lots`) | Only clearing-boundary aggregates (`A_p`, `A_lvl`, `T`) publish after clearing; all other 32-level buckets stay contract-only ciphertexts with zero direct-read ACL | Zero admin, zero owner, non-upgradeable, zero oracle; 0-HCU sub-quorum fast-cancel + 1h permissionless `abort()` | Implements Budish-Cramton-Shim (*QJE* 2015) FBA with FHE shielding against plaintext batch MEV |
| **Plaintext Batch Auctions** *(unencrypted batch / CoW)* | Endogenous uniform price, but all order sizes & limits are visible before clearing | None during submission window; block builders observe demand curve before inclusion | No FHE overhead, but vulnerable to builder selective inclusion/exclusion | **Zhang et al. (ACM EC '25 Best DeFi Paper Award)** proves plaintext batch auctions still admit polynomial-time builder MEV |
| **Per-Tick Publicly Decrypted Batch Auctions** | Uniform clearing computed in plaintext after decrypting every tick bucket's aggregate buy/sell volume | Exposes all 32 per-tick buckets every batch (revealing exact size/price on sparse single-order ticks), compared to Callbook's boundary-only aggregate release | Leaks full orderbook depth histogram every batch | Contrasts with **Arote, Saiz & Kiffer (`arXiv:2610.12535`)** Matching-phase confidentiality |
| **Oracle-Fixed Dark Pools** | **None** — execution price is locked to an external oracle feed; cannot discover endogenous prices | Can hide direction via pre-funded vaults, but relies on external oracle liveness and owner roles | External oracle & owner trust assumptions | Contrasts with endogenous FBA price discovery (Budish et al. *QJE* 2015; Canidio & Fritsch `arXiv:2307.02074`) |
| **Off-Chain MPC Dark Pools** *(e.g. Renegade)* | Continuous midpoint matching via 2-party MPC off-chain | MPC-with-abort enables probing attacks; Base mainnet empirical study reported 88% of flow routed through plaintext relayers | Relayer centralization + zero-balance griefing stalls | **Arote, Saiz, Saguillo & Kiffer (`arXiv:2609.27100`)** — Callbook eliminates MPC-with-abort, plaintext relayers, and zero-balance griefing (`r.q = 0`) |

## 2. Peer-Reviewed References

- Budish, E., Cramton, P., & Shim, J. (2015). *"The High-Frequency Trading Arms Race: Frequent Batch Auctions as a Market Design Response"*, **Quarterly Journal of Economics (QJE)**, 130(4), 1547–1621.
- Zhang, M., Li, Y., Sun, X., Chen, E., & Chen, X. (2025). *"Maximal Extractable Value in Batch Auctions"*, **ACM EC '25 (Best DeFi Paper Award — Theory Track)**.
- Arote, P., Saiz, A., Saguillo, O., & Kiffer, L. (2026). *"Cryptographic Security Is Not Enough: Privacy Gaps in the Renegade Decentralized Dark Pool"*, **`arXiv:2609.27100`**.
- Arote, P., Saiz, A., & Kiffer, L. (2026). *"SoK: Privacy-Preserving Order Matching"*, **`arXiv:2610.12535`**.
- Polychroniadou, A., Chan, T.-H. H., & Agrawal, A. (2025). *"Indifferential Privacy: A New Paradigm and Its Applications to Optimal Matching in Dark Pool Auctions"*, **`arXiv:2502.13415`** *(Callbook empirically measures `<= 14.71M HCU / <= 3.68M depth` on the local FHEVM meter and executes live within Chain 97's 20M HCU / 5M depth caps)*.

## 3. Real BSC Mainnet Empirical Grounding (72h Window)

Measured across `blocks 139,445,529 -> 140,021,132` (36,989 token launches and ~990,000 swaps on Flap, four.meme, and graduated PancakeSwap V2 pools):

| Phenomenon (BSC Mainnet Empirical Measurement) | Observed Scale | Design Implication |
| --- | --- | --- |
| **Launch & order-flow sniping** (72h) | Flap (27,622 tokens): **9.3%** had external non-creator buys in block 0, **19.7%** within 3 blocks (+60.1 BNB block-0 realized profit, +102.3 BNB blocks 0–2 lower bound). four.meme (9,367 tokens): 2.4% block-0 / 3.6% 3-block (+25.5 BNB). | Public order intent and intra-block priority extraction are real and persistent on BSC. |
| **Multi-wallet fragmentation** (72h) | Single-tx multi-wallet bundling was 0–0.02%, whereas **10.9%** of Flap block-0 external buyers shared a common funder (234 clusters) and **8.3%** of sniped Flap launches had a creator-funded buyer. | Uniform-price encrypted batches neutralize cross-wallet ordering advantages within a batch. |
| **Classic DEX sandwiches** (trailing 24h) | Strict same-sender / private-router detection found only **8 valid sandwiches** (**$394** total victim loss across ~990k swaps; +20 weak-heuristic matches). Verified consecutive PancakeSwap V2 example: **Block `139,925,428`** (`GOAT/WBNB` `0xd2ff…b8e9`, `txIndex 4 -> 5 -> 6`: frontrun [`0xc452…e416`](https://bscscan.com/tx/0xc452434fa8b48101b392c993053d6dbf0d679e24e7a03398a06718a7f00ae416), victim [`0xaab2…e4c6`](https://bscscan.com/tx/0xaab2647ffc5e3a912e6545607ce6ee6d0e6d2bfc598aa7b3f936e37097bce4c6), backrun [`0x6818…7de0`](https://bscscan.com/tx/0x68187c6cc817dfb81205440d124d2a36a8dc8dd87c1d4405ebb706301a1b7de0)), `-730.9 bps` output shortfall (`+788.5 bps` execution price penalty, `0.021100 WBNB` lost, `0`-wei V2 formula residual). Full trace in [`FORENSIC-TRACE-REPORT.md`](FORENSIC-TRACE-REPORT.md). | **Honest framing**: classic sandwiches are small on BSC today. Primary value is hiding order size and limit price during price discovery while structurally neutralizing intra-batch sandwiches as a corollary. |

## 4. BNB Chain Privacy Whitepaper — 5 Exposure Surfaces

| Exposure Surface | Callbook Exchange Control | Honest Boundary |
| --- | --- | --- |
| **1. Identity** | Permissionless wallet entry (no on-chain KYC); optional Binance `.ai` Agent ID stays client-local | `msg.sender` addresses, RPC IP, and Zama Gateway (Chain 10901) decryption requester addresses remain visible |
| **2. Balances** | Resting `cUSDCMock` / `cWBNB` balances remain ERC-7984 `euint64` ciphertexts; fixed 2 transfers per settled order | Initial ERC-20 `wrap()` and final `finalizeUnwrap()` amounts are public |
| **3. Selective Disclosure** | Three paths: permanent per-order `disclose()`, revocable contract-scoped `IACL.delegateForUserDecryption()`, and 1-bit `CallbookComplianceAttester` proofs | `disclose()` is permanent; `IACL` revocation stops future decrypts but cannot erase previously decrypted plaintexts |
| **4. Transaction Graph** | Identical 484-byte calldata in tested SDK samples across arbitrary sizes & limits; fixed 6-step normal clearing (`K=32`) | Order side (`submitBuy`/`submitSell`) and per-side order counts are public; claims scale per order (`<=6` full, `<=2` rationed) |
| **5. Intent & Execution** | Order `(q, L)` inputs stay encrypted; only clearing-boundary aggregates (`A_p`, `A_lvl`, `T`) publish after clearing | Public clearing tuple (`ok, k*, T, buyersRationed, A_p, A_lvl`) decrypts via KMS; thin-book subtraction bounds apply if counterparty sizes are known |
