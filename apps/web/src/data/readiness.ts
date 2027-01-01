export interface ReadinessRow {
  area: string;
  verified: string;
  mainnetPrerequisite: string;
}

export interface Chain56DeployedContract {
  name: string;
  role: string;
  address: `0x${string}`;
  deployTx: `0x${string}`;
  blockNumber: number;
  gasUsed: number;
  sourcifyMatch: "match" | "exact_match";
  bscscanUrl: string;
  sourcifyUrl: string;
}

export const CHAIN_56_LIVE_DEPLOYMENT = {
  chainId: 56,
  protocolId: 1,
  blockRange: "142,767,336–142,767,351",
  totalGasUsed: 9_340_033,
  gasPriceGwei: "0.06",
  gasCostBnb: "0.00056040 BNB",
  deployer: "0x6cF92ad49e62FB38fFE30491ca3b67Cfa44C9c38" as const,
  underlyingWbnb: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" as const,
  zamaHostStack: {
    acl: { version: "ACL v0.5.0", address: "0xf54F39596A0CADd7b6f3611053e710CC334f5bc9" as const, paused: false },
    executor: { version: "FHEVMExecutor v0.6.0", address: "0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25" as const },
    kmsVerifier: { version: "KMSVerifier v0.4.0", address: "0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F" as const, quorum: "7/13" },
    hcuLimit: { version: "HCULimit v0.5.0", address: "0x583C297C7A03F2Ed75fA66116CE4765CCe5A4A27" as const, maxTx: "20,000,000", maxDepth: "5,000,000" },
  },
  depositAndWrapProof: {
    txHash: "0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17" as const,
    bscscanUrl: "https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17",
    blockNumber: 142_767_347,
    timestampUtc: "2027-01-01T14:27:15Z",
    gasUsed: 362_920,
    amountBnb: "0.0001 BNB (100 lots)",
    mintedHandle: "0x9beff4dd8c799be2b4fcf61b07600510521e0b6d37ff00000000000000380500" as const,
    aclAllowedDeployer: true,
    aclAllowedWrapper: true,
    aclAllowedStranger: false,
  },
  honestScopeNote:
    "Zama has not publicly announced BNB Mainnet launch yet, and relayer.mainnet.zama.org currently returns HTTP 403 pending launch-partner API key access (request sent to developer@zama.org). MarketFactory stays fail-closed until official Zama cUSDT/cUSDC (QUOTE_TOKEN) is live (zero unaudited mainnet trading funds at risk). This live Chain-56 deployment proves real on-chain compatibility with Zama's live Chain-56 ACL v0.5.0, FHEVMExecutor v0.6.0, KMSVerifier v0.4.0, HCULimit v0.5.0, and official WBNB.",
  contracts: [
    {
      name: "ConfidentialWBNB (cWBNB)",
      role: "OZ ERC7984ERC20Wrapper v0.5.3 + depositAndWrap · protocolId=1 · underlying=WBNB",
      address: "0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a",
      deployTx: "0xbd7e93cd0b43cc0f0be483016b25e76146ee7d0010bc527db9aa0a0491388a8d",
      blockNumber: 142_767_343,
      gasUsed: 2_615_485,
      sourcifyMatch: "match",
      bscscanUrl: "https://bscscan.com/address/0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a",
      sourcifyUrl: "https://repo.sourcify.dev/56/0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a",
    },
    {
      name: "TwoSidedMarket (Impl)",
      role: "Non-upgradeable implementation linked to Chain-56 Clearing & Orders · protocolId=1",
      address: "0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0",
      deployTx: "0x17b8d0029d97cda3b753c0a047ecbbfbfd873e1387c00bd00d41b984d2c44af6",
      blockNumber: 142_767_351,
      gasUsed: 2_993_940,
      sourcifyMatch: "match",
      bscscanUrl: "https://bscscan.com/address/0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0",
      sourcifyUrl: "https://repo.sourcify.dev/56/0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0",
    },
    {
      name: "Clearing (Library · CREATE2)",
      role: "O(1) 6-step FHE clearing library · identical deterministic address as Chain 97",
      address: "0x4A8535B6B889F232a15049FE550B79c085032494",
      deployTx: "0x8e1a8d1c6336682b2ee8c52e61c96fac38dd09335fd2170855f3186d7c8b14e0",
      blockNumber: 142_767_336,
      gasUsed: 1_552_136,
      sourcifyMatch: "match",
      bscscanUrl: "https://bscscan.com/address/0x4A8535B6B889F232a15049FE550B79c085032494",
      sourcifyUrl: "https://repo.sourcify.dev/56/0x4A8535B6B889F232a15049FE550B79c085032494",
    },
    {
      name: "Orders (Library · CREATE2)",
      role: "Encrypted 5-bit mux & zero-dust claim library · identical deterministic address as Chain 97",
      address: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
      deployTx: "0x5f7744bf5e0b52e672b7dd8f406161d6d91612b0dc284e33c33305eab880bfa9",
      blockNumber: 142_767_340,
      gasUsed: 1_815_552,
      sourcifyMatch: "match",
      bscscanUrl: "https://bscscan.com/address/0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
      sourcifyUrl: "https://repo.sourcify.dev/56/0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
    },
  ] as readonly Chain56DeployedContract[],
} as const;

export const MAINNET_READINESS_MATRIX: readonly ReadinessRow[] = [
  {
    area: "Governance & Immutability",
    verified:
      "Admin-free, non-upgradeable contracts: 6/6 dual-verified on Chain 97 (Sourcify + BscScan Testnet) AND 4/4 base contracts (Clearing, Orders, ConfidentialWBNB, TwoSidedMarket impl) live & Sourcify-verified on BSC Mainnet (Chain 56).",
    mainnetPrerequisite:
      "Zama BSC Mainnet (Chain 56) Relayer access: Live Chain-56 host contracts are ALREADY deployed (ACL v0.5.0, FHEVMExecutor v0.6.0, KMSVerifier v0.4.0 7/13 quorum, HCULimit v0.5.0 20M/5M, InputVerifier v0.2.0) and verified live via DeployBscMainnet.s.sol; however, Zama has not publicly announced BNB Mainnet launch yet (relayer.mainnet.zama.org returns HTTP 403 without an API key; onboarding requested via developer@zama.org).",
  },
  {
    area: "Multi-Chain & HCU Envelope",
    verified:
      "ZamaMultiChainConfig verified LIVE on both Chain 97 (protocolId 10001) and Chain 56 (protocolId 1; ConfidentialWBNB 0xCd2a...ce4a + TwoSidedMarket impl 0x7bc3...45a0 + live depositAndWrap(0.0001 BNB) tx 0x58d3...7f17). Live Chain-56 HCULimit v0.5.0 enforces 20M HCU/tx and 5M depth/tx — keeping every Callbook call (<= 14.71M HCU / <= 3.68M depth) inside mainnet caps.",
    mainnetPrerequisite:
      "Post-launch HCULimit governance monitoring: Chain 56 currently sets globalHCUCapPerBlock to type(uint48).max (unbounded per-block). If Zama later tightens per-block HCU caps, our keeper's HCUBlockLimitExceeded deferral handles retries cleanly.",
  },
  {
    area: "Confidential Token Wrappers",
    verified:
      "Unmodified OpenZeppelin ERC7984ERC20Wrapper v0.5.3 compiles under @fhevm/solidity 0.14.9, wraps 18-decimal BSC WBNB (rate 10^12, decimals 6), and executed LIVE depositAndWrap(0.0001 BNB) on BSC Mainnet (Chain 56, block #142,767,347) over official WBNB (0xbb4C...095c), minting euint64 handle 0x9beff4dd...00380500 with live Chain-56 ACL.isAllowed=true.",
    mainnetPrerequisite:
      "Official mainnet confidential quote token: Testnet uses Zama cUSDCMock (0xbD87...9e78). MarketFactory stays fail-closed on Chain 56 until official Zama/issuer-backed cUSDT or cUSDC wrappers (or an audited OZ ERC7984ERC20Wrapper over BSC USDT/USDC) are supplied as QUOTE_TOKEN.",
  },
  {
    area: "Correctness & Security",
    verified:
      "24 consecutive FHE batches (0 dust), 64 fuzz runs + 112 brute-force differential seeds, stateful invariants I1–I13 (336 calls), 5/5 substantive mutants killed, Break-In 2.0 (888/888 sealed handles refused, 78/78 control readable), Slither 0.11.6 triaged (0 Critical / 0 High).",
    mainnetPrerequisite:
      "Independent third-party security audit: Internal testing, differential fuzzing, mutation tests, and Slither do not replace an external FHE + smart-contract audit prior to opening live mainnet trading markets.",
  },
  {
    area: "Keeper & Fee Economics",
    verified:
      "Autonomous TypeScript keeper verified live on Chain 97 (66.1 MB live RSS inside 128 MB Docker cap) and in 7/7 simulation tests (6-step clear, settle, <=6 full / <=2 rationed claims, 1h abort recovery, HCUBlockLimitExceeded deferral).",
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
  sourcifyUrl?: string;
}

export const NETWORK_ADDRESSES: readonly NetworkAddressRow[] = [
  { network: "BSC Testnet (97)", asset: "Callbook TwoSidedMarket (cWBNB/cUSDCMock)", address: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E", status: "Live on Chain 97 (EIP-1167 clone · block 149,224,316)" },
  { network: "BSC Testnet (97)", asset: "Callbook ComplianceAttester (1-Bit Plugin v2)", address: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa", status: "Live on Chain 97 (bound to immutable MARKET · Sourcify exact_match · supersedes v1 0xb4BC...12Ce)", sourcifyUrl: "https://repo.sourcify.dev/97/0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa" },
  { network: "BSC Testnet (97)", asset: "Callbook ConfidentialWBNB (cWBNB)", address: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4", status: "Live on Chain 97 (Sourcify exact_match)", sourcifyUrl: "https://repo.sourcify.dev/97/0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4" },
  { network: "BSC Testnet (97)", asset: "Callbook MarketFactory", address: "0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c", status: "Live on Chain 97 (Sourcify match)", sourcifyUrl: "https://repo.sourcify.dev/97/0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c" },
  { network: "BSC Testnet (97)", asset: "Callbook TwoSidedMarket (Impl)", address: "0x220384A170F31625e7f71b04F8514F1bE586164", status: "Live on Chain 97 (Sourcify match)", sourcifyUrl: "https://repo.sourcify.dev/97/0x220384A170F31625e7f71b04F8514F1bE586164" },
  { network: "BSC Testnet (97)", asset: "Callbook Clearing (Library)", address: "0x4A8535B6B889F232a15049FE550B79c085032494", status: "Live on Chain 97 (Sourcify exact_match)", sourcifyUrl: "https://repo.sourcify.dev/97/0x4A8535B6B889F232a15049FE550B79c085032494" },
  { network: "BSC Testnet (97)", asset: "Callbook Orders (Library)", address: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912", status: "Live on Chain 97 (Sourcify exact_match)", sourcifyUrl: "https://repo.sourcify.dev/97/0x2F5E5eC0241a5269a1DAA32423005858BE58d912" },
  { network: "BSC Testnet (97)", asset: "Official WBNB", address: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd", status: "Live (cWBNB.underlying())" },
  { network: "BSC Testnet (97)", asset: "Zama Official cUSDCMock", address: "0xbD875FBC6048461f703691793049Da082CeF9e78", status: "Live (market.quote())" },
  { network: "BSC Testnet (97)", asset: "Zama Official USDCMock", address: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_ACL_HOST", address: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_FHEVM_EXECUTOR", address: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_KMS_VERIFIER", address: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB", status: "Live" },
  { network: "BSC Testnet (97)", asset: "Zama BNB_HCU_LIMIT", address: "0x7bDfa66E82659de3e47C6bc69E97B82f7142441E", status: "Live (20M HCU / 5M depth verified)" },
  { network: "BSC Testnet (97)", asset: "Zama ConfidentialTokenWrappersRegistry", address: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43", status: "Live (cUSDCMock = true; cWBNB self-deployed OZ v0.5.3)" },
  { network: "BSC Mainnet (56)", asset: "Callbook ConfidentialWBNB (cWBNB)", address: "0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a", status: "LIVE on Chain 56 · Sourcify match · protocolId=1 · depositAndWrap(0.0001 BNB) verified", sourcifyUrl: "https://repo.sourcify.dev/56/0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a" },
  { network: "BSC Mainnet (56)", asset: "Callbook TwoSidedMarket (Impl)", address: "0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0", status: "LIVE on Chain 56 · Sourcify match · protocolId=1", sourcifyUrl: "https://repo.sourcify.dev/56/0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0" },
  { network: "BSC Mainnet (56)", asset: "Callbook Clearing (Library · CREATE2)", address: "0x4A8535B6B889F232a15049FE550B79c085032494", status: "LIVE on Chain 56 · Sourcify match · same CREATE2 addr as Chain 97", sourcifyUrl: "https://repo.sourcify.dev/56/0x4A8535B6B889F232a15049FE550B79c085032494" },
  { network: "BSC Mainnet (56)", asset: "Callbook Orders (Library · CREATE2)", address: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912", status: "LIVE on Chain 56 · Sourcify match · same CREATE2 addr as Chain 97", sourcifyUrl: "https://repo.sourcify.dev/56/0x2F5E5eC0241a5269a1DAA32423005858BE58d912" },
  { network: "BSC Mainnet (56)", asset: "Official WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", status: "Live on BSC Mainnet (cWBNB.underlying(), holds 0.0001 WBNB live backing)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet ACL (v0.5.0)", address: "0xf54F39596A0CADd7b6f3611053e710CC334f5bc9", status: "Live on Chain 56 (paused=false · live isAllowed=true / stranger=false verified)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet FHEVMExecutor (v0.6.0)", address: "0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25", status: "Live on Chain 56 (minted live euint64 handle 0x9beff4dd...00380500)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet KMSVerifier (v0.4.0)", address: "0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F", status: "Live on Chain 56 (7/13 KMS quorum verified)" },
  { network: "BSC Mainnet (56)", asset: "Zama Mainnet HCULimit (v0.5.0)", address: "0x583C297C7A03F2Ed75fA66116CE4765CCe5A4A27", status: "Live on Chain 56 (20M HCU/tx · 5M depth/tx)" },
  { network: "BSC Mainnet (56)", asset: "MarketFactory, Official cUSDT/cUSDC & Mainnet Relayer API Key", address: "Fail-closed pending Zama BSC Mainnet public announcement", status: "relayer.mainnet.zama.org HTTP 403 · API key requested via developer@zama.org" },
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
