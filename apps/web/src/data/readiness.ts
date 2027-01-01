export interface ReadinessRow {
  area: string;
  verified: string;
  mainnetPrerequisite: string;
}

export const MAINNET_READINESS_MATRIX: readonly ReadinessRow[] = [
  {
    area: "Governance & Immutability",
    verified:
      "Admin-free, non-upgradeable contracts: TwoSidedMarket (EIP-1167 clone), MarketFactory, Clearing, Orders, ConfidentialWBNB, and CallbookComplianceAttester v2 have zero owner, zero pause switch, and zero upgrade path (6/6 dual-verified on Sourcify + BscScan Testnet).",
    mainnetPrerequisite:
      "Zama BSC Mainnet (Chain 56) Relayer access: Live Chain-56 host contracts are ALREADY deployed (ACL v0.5.0, FHEVMExecutor v0.6.0, KMSVerifier v0.4.0 7/13 quorum, HCULimit v0.5.0 20M/5M, InputVerifier v0.2.0) and fork-verified via DeployBscMainnet.s.sol; however, Zama has not publicly announced BSC Mainnet Relayer access (relayer.mainnet.zama.org returns HTTP 403 without an API key; onboarding requested via developer@zama.org).",
  },
  {
    area: "Multi-Chain & HCU Envelope",
    verified:
      "ZamaMultiChainConfig verified live on Chain 97 (protocolId 10001) and Chain-56 fork (protocolId 1; DeployBscMainnet.s.sol + depositAndWrap 0.0001 BNB succeeded). Chain-56 HCULimit v0.5.0 enforces 20M HCU/tx and 5M depth/tx — identical to Chain 97 — keeping every production call (<= 14.71M HCU / <= 3.68M depth) safely inside mainnet caps.",
    mainnetPrerequisite:
      "Post-launch HCULimit governance monitoring: Chain 56 currently sets globalHCUCapPerBlock to type(uint48).max (unbounded per-block). If Zama later tightens per-block HCU caps, our keeper's HCUBlockLimitExceeded deferral handles retries cleanly.",
  },
  {
    area: "Confidential Token Wrappers",
    verified:
      "Unmodified OpenZeppelin ERC7984ERC20Wrapper v0.5.3 compiles under @fhevm/solidity 0.14.9, wraps 18-decimal BSC WBNB (rate 10^12, decimals 6), passes Chain-97 live execution AND Chain-56 fork depositAndWrap(0.0001 BNB) against official Mainnet WBNB (0xbb4C...095c) + live Zama Chain-56 ACL.",
    mainnetPrerequisite:
      "Official mainnet confidential quote token: Testnet uses Zama cUSDCMock (0xbD87...9e78). Mainnet requires official Zama/issuer-backed cUSDT or cUSDC wrappers (or an audited OZ ERC7984ERC20Wrapper over BSC USDT/USDC) passed as QUOTE_TOKEN to DeployBscMainnet.s.sol.",
  },
  {
    area: "Correctness & Security",
    verified:
      "24 consecutive FHE batches (0 dust), 64 fuzz runs + 112 brute-force differential seeds, stateful invariants I1–I13 (336 calls), 5/5 substantive mutants killed, Slither 0.11.6 triaged (0 Critical / 0 High).",
    mainnetPrerequisite:
      "Independent third-party security audit: Internal testing, differential fuzzing, mutation tests, and Slither do not replace an external FHE + smart-contract audit prior to mainnet funds.",
  },
  {
    area: "Keeper & Fee Economics",
    verified:
      "Autonomous TypeScript keeper verified in simulation (6-step clear, settle, <=6 full / <=2 rationed claims, 1h abort recovery, HCUBlockLimitExceeded deferral) under 128 MB Docker memory cap (99.9 MB RSS).",
    mainnetPrerequisite:
      "Mainnet gas economics & fee calibration: Current 0.0001 BNB per-order fee (60% clearing / 30% claiming / 10% completion) is sized for testnet and must be calibrated against live BSC gas and Zama protocol fees.",
  },
  {
    area: "Timeout & Liveness",
    verified:
      "Permissionless abort() after closeAt + 3600s verified from OPEN, CLEARING, and DECRYPTING states, returning 100% of escrowed confidential principal with zero admin or KMS dependency.",
    mainnetPrerequisite:
      "Relayer & KMS unwrap SLA: Market refunds require zero decryption once aborted, but unwrapping ERC-7984 back to plain ERC-20 via finalizeUnwrap() still depends on Zama public decryption availability.",
  },
] as const;

export interface NetworkAddressRow {
  network: string;
  asset: string;
  address: string;
  status: string;
}

export const NETWORK_ADDRESSES: readonly NetworkAddressRow[] = [
  { network: "BSC Testnet (97)", asset: "Callbook TwoSidedMarket (cWBNB/cUSDCMock)", address: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E", status: "Live on Chain 97 (EIP-1167 clone · block 149,224,316)" },
  { network: "BSC Testnet (97)", asset: "Callbook ComplianceAttester (1-Bit Plugin v2)", address: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa", status: "Live on Chain 97 (bound to immutable MARKET · Sourcify exact_match · supersedes v1 0xb4BC...12Ce)" },
  { network: "BSC Testnet (97)", asset: "Callbook ConfidentialWBNB (cWBNB)", address: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4", status: "Live on Chain 97 (Sourcify exact_match)" },
  { network: "BSC Testnet (97)", asset: "Callbook MarketFactory", address: "0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c", status: "Live on Chain 97 (Sourcify match)" },
  { network: "BSC Testnet (97)", asset: "Callbook TwoSidedMarket (Impl)", address: "0x220384A170F31625e7f71b04F8514F1bE5386164", status: "Live on Chain 97 (Sourcify match)" },
  { network: "BSC Testnet (97)", asset: "Callbook Clearing (Library)", address: "0x4A8535B6B889F232a15049FE550B79c085032494", status: "Live on Chain 97 (Sourcify exact_match)" },
  { network: "BSC Testnet (97)", asset: "Callbook Orders (Library)", address: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912", status: "Live on Chain 97 (Sourcify exact_match)" },
  { network: "BSC Testnet (97)", asset: "Official WBNB", address: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd", status: "Live (cWBNB.underlying())" },
  { network: "BSC Testnet (97)", asset: "Zama Official cUSDCMock", address: "0xbD875FBC6048461f703691793049Da082CeF9e78", status: "Live (market.quote())" },
  { network: "BSC Testnet (97)", asset: "Zama Official USDCMock", address: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_ACL_HOST", address: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_FHEVM_EXECUTOR", address: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_KMS_VERIFIER", address: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_HCU_LIMIT", address: "0x7bDfa66E82659de3e47C6bc69E97B82f7142441E", status: "Live (20M HCU / 5M depth verified)" },
  { network: "BSC Testnet (97)", asset: "Zama ConfidentialTokenWrappersRegistry", address: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43", status: "Live (cUSDCMock = true; cWBNB self-deployed OZ v0.5.3)" },
  { network: "BSC Mainnet (56)", asset: "Official WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", status: "Live on BSC Mainnet (fork-verified with ConfidentialWBNB depositAndWrap)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet ACL (v0.5.0)", address: "0xf54F39596A0CADd7b6f3611053e710CC334f5bc9", status: "Live on Chain 56 (paused=false · fork-verified)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet FHEVMExecutor (v0.6.0)", address: "0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25", status: "Live on Chain 56 (fork-verified)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet KMSVerifier (v0.4.0)", address: "0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F", status: "Live on Chain 56 (7/13 KMS quorum verified)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet HCULimit (v0.5.0)", address: "0x583C297C7A03F2Ed75fA66116CE4765CCe5A4A27", status: "Live on Chain 56 (20M HCU/tx · 5M depth/tx)" },
  { network: "BSC Mainnet (56)", asset: "Official cUSDT / cUSDC & Mainnet Relayer API Key", address: "Pending Zama BSC Mainnet public announcement", status: "Relayer API key requested via developer@zama.org" },
] as const;

/**
 * BSC Mainnet empirical dataset (72h sniping + 24h sandwich measurement).
 * Blocks 139,445,529 -> 140,021,132 (2026-12-15 to 2026-12-18 UTC+8).
 */
export const BSC_EMPIRICAL_DATA = {
  blockRange: "139,445,529 -> 140,021,132",
  windowHours: 72,
  bnbPriceUsd: 432.5,
  flapTotalTokens: 27_622,
  flapBlock0SnipePct: 9.3,
  flapBlock3SnipePct: 19.7,
  flapBlock0RealizedBnb: 60.1,
  flapBlock3RealizedBnb: 102.3,
  flapSharedFunderPct: 10.9,
  flapSharedFunderClusters: 234,
  flapCreatorFundedPct: 8.3,
  fourMemeTotalTokens: 9_367,
  fourMemeBlock0SnipePct: 2.4,
  fourMemeBlock3SnipePct: 3.6,
  sandwichWindowHours: 24,
  sandwichSwapsAnalyzed: 989_942, // 364,191 Flap + 35,948 four.meme + 589,803 Pancake V2
  strictValidSandwiches: 8,
  strictVictimLossUsd: 394,
  weakHeuristicMatches: 20,
  largestStrictSandwich: {
    venue: "Flap bonding curve (strict adjacent)",
    block: 139_901_177,
    victimLossUsd: 342.2,
    attackerGrossUsd: 284.6,
    frontrunTx: "0xf44843261fc32de418376102cfc862477052eeb6021bd1a83c487efec76fd88c",
    victimTx: "0x1157382ac4d8589597f048bd94def3273af240ffa0bc65f90385f7e6a0c8ed14",
    backrunTx: "0x47723cd526274dcfac316e1b726387a546da9d68ac56db8be680897719020e9b",
  },
} as const;
