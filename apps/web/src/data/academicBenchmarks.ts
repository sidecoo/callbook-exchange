export interface ExposureSurfaceRow {
  surface: string;
  threat: string;
  callbookMitigation: string;
  honestBoundary: string;
}

export interface ArchitectureComparisonRow {
  protocolModel: string;
  priceDiscovery: string;
  bookConfidentiality: string;
  trustAndLiveness: string;
  academicReference: string;
}

export interface AcademicCitation {
  id: string;
  authors: string;
  title: string;
  venue: string;
  relevanceToCallbook: string;
}

/**
 * Alignment with BNB Chain Privacy Whitepaper ("Public Settlement, Private Books") 5 Exposure Surfaces.
 */
export const BNB_FIVE_EXPOSURE_SURFACES: readonly ExposureSurfaceRow[] = [
  {
    surface: "1. Identity",
    threat: "Linking real-world entities or trading desks to order flow and treasury balances.",
    callbookMitigation:
      "Permissionless wallet access (no KYC gate on-chain); optional Binance Wallet .ai Agent ID metadata stays strictly client-local and never writes identity PII on-chain.",
    honestBoundary: "Wallet addresses (msg.sender) and RPC IP metadata remain public on BSC L1.",
  },
  {
    surface: "2. Balances",
    threat: "Public treasury size and post-trade inventory exposure enabling copy-trading and liquidation hunting.",
    callbookMitigation:
      "All resting quote (cUSDCMock) and base (cWBNB) balances are ERC-7984 euint64 ciphertexts; settled orders always emit 2 fixed-shape encrypted transfers.",
    honestBoundary: "Initial ERC-20 wrap() and final finalizeUnwrap() amounts are public; shield round numbers before batch entry.",
  },
  {
    surface: "3. Selective Disclosure",
    threat: "Regulated desks and treasuries cannot adopt black-box privacy pools without auditable sub-ledgers or revocable compliance access.",
    callbookMitigation:
      "Dual-path Zama ACL compliance: (a) per-order immutable disclose(orderId, viewer) (<=3 viewers) for isolated receipt audits; (b) contract-scoped time-bounded revocable IACL.delegateForUserDecryption() paired with Goldsky zama.decrypted_transfers.",
    honestBoundary: "IACL delegation covers all handles on the delegated token contract until expiry or revocation; use disclose() for single-order isolation.",
  },
  {
    surface: "4. Transaction Graph",
    threat: "Inferring execution outcomes, order sizes, or fill status from calldata length, gas anomalies, or transfer counts.",
    callbookMitigation:
      "Identical calldata length across arbitrary order quantities & limit levels (verified in Live On-Chain Forensic Diff), constant 2 ERC-7984 transfers per settled order (1 per refund), and O(1) 6-step clearing regardless of order count.",
    honestBoundary: "Order side (submitBuy vs submitSell) and per-side batch counts are public; thin batches with 1 external order beside disclosed demo wallets allow total subtraction.",
  },
  {
    surface: "5. Intent & Execution",
    threat: "Intra-batch order-flow copying, strategic late entry, and builder equilibrium manipulation in plaintext batch auctions.",
    callbookMitigation:
      "Every limit price (euint8 L) and lot quantity (euint64 q) is FHE-encrypted through the entire 60s window and 6-step uniform clearing; all 32 per-level demand/supply buckets (DL_k, SL_k) stay contract-only ciphertexts forever.",
    honestBoundary: "After phase 4, only the fixed 6-field clearing tuple (ok, k*, T, buyersRationed, A_p, A_lvl) is decrypted via Zama KMS threshold signatures.",
  },
] as const;

/**
 * Rigorous academic & peer architecture matrix (neutral, evidence-backed).
 */
export const ARCHITECTURE_BENCHMARK_MATRIX: readonly ArchitectureComparisonRow[] = [
  {
    protocolModel: "Callbook Exchange (Two-Sided FHE Price-Ladder Batch Auction)",
    priceDiscovery:
      "Endogenous uniform clearing price p* maximizing encrypted volume across 32 ticks (0.5%/tick) with measurable price improvement",
    bookConfidentiality:
      "Only clearing-boundary aggregates (A_p, A_lvl, T) publish after clearing; all other 32-level buckets stay contract-only ciphertexts with zero direct-read ACL",
    trustAndLiveness:
      "Zero admin, zero owner, non-upgradeable, no oracle dependency; 0-HCU sub-quorum fast-cancel + 1-hour permissionless abort()",
    academicReference:
      "Implements Budish-Cramton-Shim (QJE 2015) FBA with FHE shielding against ACM EC '25 plaintext batch MEV",
  },
  {
    protocolModel: "Plaintext Frequent Batch Auctions (e.g. Unencrypted Batch / CoW)",
    priceDiscovery: "Endogenous uniform price, but all order sizes and limit prices are visible before clearing",
    bookConfidentiality: "None during submission window; builders/searchers see full demand curve before block inclusion",
    trustAndLiveness: "No FHE overhead, but vulnerable to builder selective inclusion/exclusion attacks",
    academicReference:
      "Zhang et al. (ACM EC '25 Best DeFi Paper) proves plaintext batch auctions still admit polynomial-time builder MEV",
  },
  {
    protocolModel: "Per-Tick Publicly Decrypted Batch Auctions",
    priceDiscovery: "Uniform clearing computed in plaintext after decrypting every tick bucket's aggregate buy/sell volume",
    bookConfidentiality:
      "Reveals all 32 per-tick buckets every batch (exposing single-order sparse ticks), compared to Callbook's boundary-only aggregate release",
    trustAndLiveness: "Leaks entire orderbook depth histogram every batch; vulnerable to sparse-bucket deanonymization",
    academicReference:
      "Violates SoK (arXiv:2610.12535) Matching-phase confidentiality by leaking intermediate discovery state",
  },
  {
    protocolModel: "Oracle-Fixed Dark Pools",
    priceDiscovery:
      "None — execution price is locked to an external oracle feed (e.g. Chainlink); cannot discover prices on thin or novel pairs",
    bookConfidentiality:
      "Can hide direction via pre-funded vaults, but depends on oracle liveness, admin/owner role, and single LP treasury",
    trustAndLiveness: "External oracle & owner trust assumptions; passive price-taker model only",
    academicReference:
      "Contrasts with endogenous FBA price discovery (Budish et al. QJE 2015; Canidio & Fritsch arXiv:2307.02074)",
  },
  {
    protocolModel: "Off-Chain MPC Dark Pools (e.g. Renegade)",
    priceDiscovery: "Continuous midpoint matching via 2-party MPC off-chain",
    bookConfidentiality:
      "MPC-with-abort enables probing attacks; Base mainnet measurement shows 88% of flow routed through plaintext relayers",
    trustAndLiveness:
      "Relayer centralization + missing input-consistency checks allow zero-balance griefing stalls",
    academicReference:
      "Arote, Saiz, Saguillo & Kiffer (arXiv:2609.27100) — Callbook eliminates MPC-with-abort, plaintext relayers & zero-balance griefing (r.q = 0)",
  },
] as const;

export const ACADEMIC_CITATIONS: readonly AcademicCitation[] = [
  {
    id: "BCS15",
    authors: "Budish, E., Cramton, P., & Shim, J. (2015)",
    title: "The High-Frequency Trading Arms Race: Frequent Batch Auctions as a Market Design Response",
    venue: "Quarterly Journal of Economics (QJE), 130(4), 1547–1621",
    relevanceToCallbook:
      "Establishes discrete-time frequent batch auctions (60s) with a single uniform clearing price p* to structurally eliminate intra-block latency arbitrage.",
  },
  {
    id: "EC25",
    authors: "Zhang, M., Li, Y., Sun, X., Chen, E., & Chen, X. (2025)",
    title: "Maximal Extractable Value in Batch Auctions",
    venue: "ACM EC '25 (Best DeFi Paper Award — Theory Track)",
    relevanceToCallbook:
      "Proves batching alone is insufficient: in plaintext batch auctions, builders still extract MEV by selectively including/excluding orders. Proves why FHE-sealed (q, L) inputs are necessary.",
  },
  {
    id: "ASK26a",
    authors: "Arote, P., Saiz, A., Saguillo, O., & Kiffer, L. (2026)",
    title: "Cryptographic Security Is Not Enough: Privacy Gaps in the Renegade Decentralized Dark Pool",
    venue: "arXiv:2609.27100",
    relevanceToCallbook:
      "Documents 3 MPC dark-pool gaps: MPC-with-abort probing, 88% plaintext relayer centralization, and zero-balance griefing. Callbook's on-chain FHE has zero MPC abort, zero plaintext relayer, and silent zero-transfer rejection (r.q = 0).",
  },
  {
    id: "ASK26b",
    authors: "Arote, P., Saiz, A., & Kiffer, L. (2026)",
    title: "SoK: Privacy-Preserving Order Matching",
    venue: "arXiv:2610.12535",
    relevanceToCallbook:
      "Classifies 22 private matching protocols across Representation, Discovery, Matching, and Settlement — directly mirrored by our 10x9 visibility.json & THREAT-MODEL.md matrix.",
  },
  {
    id: "PCA25",
    authors: "Polychroniadou, A., Chan, T.-H. H., & Agrawal, A. (2025)",
    title: "Indifferential Privacy: A New Paradigm and Its Applications to Optimal Matching in Dark Pool Auctions",
    venue: "arXiv:2502.13415",
    relevanceToCallbook:
      "Argues FHE dark-pool matching faces severe compute bottlenecks; Callbook answers with 5-bit mux + 6-step clearing measured at <= 14.71M HCU / <= 3.68M depth on the local FHEVM meter and executing live within Chain 97's 20M HCU / 5M depth caps.",
  },
] as const;

export const SIDECOO_AGENT_IDENTITY = {
  teamName: "sidecoo",
  websiteUrl: "https://sidecoo.com",
  binanceAgentIdRank: "#8",
  binancePioneerRank: "#3",
  defaultHandle: "sidecoo.ai",
  description:
    "Built by sidecoo (Binance Wallet Official Agent ID #8 · Pioneer #3). Supports optional client-local .ai Agent ID tagging alongside zero-backend disclose() and revocable IACL compliance audits.",
} as const;
