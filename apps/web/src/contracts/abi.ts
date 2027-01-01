export const PROTOCOL_CONSTANTS = {
  CHAIN_ID_TESTNET: 97,
  CHAIN_ID_MAINNET: 56,
  PROTOCOL_ID_TESTNET: 10001,
  PROTOCOL_ID_MAINNET: 1,
  K: 32,
  TICK_BPS: 50, // 0.5% per tick (center / 200)
  BATCH_WINDOW_SEC: 60,
  DEFAULT_DEADLINE_SEC: 3600,
  DEFAULT_MIN_ANCHOR_VOLUME: 10_000n, // 0.01 BNB (10,000 raw cWBNB lots)
  MIN_FUNDED_PER_SIDE: 3,
  MAX_ORDERS_PER_SIDE: 1024,
  MAX_Q: 1_073_741_824n, // 1 << 30
  MAX_PRICE: 8_388_607n, // (1 << 23) - 1
  MAX_VIEWERS_PER_ORDER: 3,
  MAX_FULL_CLAIM_BATCH: 6,
  MAX_RATIONED_CLAIM_BATCH: 2,
  ORDER_FEE_WEI: 100_000_000_000_000n, // 0.0001 BNB (1e14 wei)
  CWBNB_RATE: 1_000_000_000_000n, // 10^12 wei per raw cWBNB unit (decimals = 6)
  LOT_SIZE_BNB: 0.000001, // 1 raw cWBNB = 10^-6 BNB = 1 lot in TwoSidedMarket
} as const;

export const CHAIN_97_ADDRESSES = {
  TwoSidedMarket: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E",
  ConfidentialWBNB: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4",
  MarketFactory: "0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c",
  TwoSidedMarketImpl: "0x220384A170F31625e7f71b04F8514F1bE5386164",
  ClearingLibrary: "0x4A8535B6B889F232a15049FE550B79c085032494",
  OrdersLibrary: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
  CallbookComplianceAttester: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa",
  WBNB: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd",
  cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  USDCMock: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",
  BNB_ACL_HOST: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  BNB_FHEVM_EXECUTOR: "0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08",
  BNB_KMS_VERIFIER: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  BNB_HCU_LIMIT: "0x7bDfa66E82659de3e47C6bc69E97B82f7142441E",
  ConfidentialTokenWrappersRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  GUEST_FAUCET_URL: "https://callbook-faucet.sidecoo.com",
  MULTICALL3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  RPC_URL: "https://bsc-testnet.bnbchain.org",
  FALLBACK_RPC_URL: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  EXPLORER_URL: "https://testnet.bscscan.com",
} as const;

export const CHAIN_97_RPC_ROTATION = [
  "https://bsc-testnet.bnbchain.org",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  "https://bsc-testnet-rpc.publicnode.com",
] as const;

export const CHAIN_56_ADDRESSES = {
  ConfidentialWBNB: "0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a",
  TwoSidedMarketImpl: "0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0",
  ClearingLibrary: "0x4A8535B6B889F232a15049FE550B79c085032494",
  OrdersLibrary: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
  WBNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  USDT: "0x55d398326f99059fF775485246999027B3197955",
  ZAMA_ACL: "0xf54F39596A0CADd7b6f3611053e710CC334f5bc9",
  ZAMA_FHEVM_EXECUTOR: "0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25",
  ZAMA_KMS_VERIFIER: "0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F",
  ZAMA_HCU_LIMIT: "0x583C297C7A03F2Ed75fA66116CE4765CCe5A4A27",
  ZAMA_INPUT_VERIFIER: "0x0F2F81FCE830d920B83fF67BA0b3CB2F1eD05104",
  DEPLOYER: "0x6cF92ad49e62FB38fFE30491ca3b67Cfa44C9c38",
  DEPOSIT_WRAP_TX: "0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17",
  MINTED_HANDLE: "0x9beff4dd8c799be2b4fcf61b07600510521e0b6d37ff00000000000000380500",
  EXPLORER_URL: "https://bscscan.com",
  SOURCIFY_BASE_URL: "https://repo.sourcify.dev/56",
} as const;

export const BATCH_STATES = [
  "NONE",
  "OPEN",
  "CLEARING",
  "DECRYPTING",
  "REFUNDING",
  "SETTLED",
] as const;

export type BatchStateName = (typeof BATCH_STATES)[number];

/**
 * Exact ABI matching contracts/src/TwoSidedMarket.sol and CallbookBook.sol.
 */
export const TWO_SIDED_MARKET_ABI = [
  { type: "function", name: "BATCH_WINDOW", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "K", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
  { type: "function", name: "initialCenter", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "FEE", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "MAX_Q", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "MAX_ORDERS", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint16" }] },
  { type: "function", name: "MAX_FULL_CLAIM_BATCH", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "MAX_RATIONED_CLAIM_BATCH", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "DEFAULT_DEADLINE", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "DEFAULT_MIN_ANCHOR_VOLUME", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "minAnchorVolume", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "quote", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "base", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  { type: "function", name: "deadline", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "current", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "latestSettled", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "nOrders", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "credits", stateMutability: "view", inputs: [{ name: "keeper", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
  {
    type: "function",
    name: "info",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint64" }],
    outputs: [
      { name: "state", type: "uint8" },
      { name: "closeAt", type: "uint64" },
      { name: "source", type: "uint64" },
      { name: "ladderId", type: "bytes32" },
      { name: "phase", type: "uint8" },
      { name: "cursor", type: "uint8" },
    ],
  },
  {
    type: "function",
    name: "prices",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint64" }],
    outputs: [{ name: "", type: "uint64[]" }],
  },
  {
    type: "function",
    name: "counts",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint64" }],
    outputs: [
      { name: "", type: "uint16" },
      { name: "", type: "uint16" },
    ],
  },
  {
    type: "function",
    name: "result",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint64" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "ok", type: "bool" },
          { name: "k", type: "uint8" },
          { name: "volume", type: "uint64" },
          { name: "buyersRationed", type: "bool" },
          { name: "priority", type: "uint64" },
          { name: "level", type: "uint64" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "handles",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint64" }],
    outputs: [{ name: "", type: "bytes32[]" }],
  },
  {
    type: "function",
    name: "receipt",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "owner", type: "address" },
          { name: "batch", type: "uint64" },
          { name: "buy", type: "bool" },
          { name: "claimed", type: "bool" },
          { name: "limit", type: "bytes32" },
          { name: "requested", type: "bytes32" },
          { name: "q", type: "bytes32" },
          { name: "need", type: "bytes32" },
          { name: "escrow", type: "bytes32" },
          { name: "fill", type: "bytes32" },
          { name: "payment", type: "bytes32" },
          { name: "refund", type: "bytes32" },
          { name: "baseDebt", type: "bytes32" },
          { name: "quoteDebt", type: "bytes32" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "viewers",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [{ name: "", type: "address[]" }],
  },
  {
    type: "function",
    name: "submitBuy",
    stateMutability: "payable",
    inputs: [
      { name: "ladderId", type: "bytes32" },
      { name: "maxBatchId", type: "uint64" },
      { name: "q", type: "bytes32" },
      { name: "limit", type: "bytes32" },
      { name: "proof", type: "bytes" },
    ],
    outputs: [{ name: "id", type: "uint256" }],
  },
  {
    type: "function",
    name: "submitSell",
    stateMutability: "payable",
    inputs: [
      { name: "ladderId", type: "bytes32" },
      { name: "maxBatchId", type: "uint64" },
      { name: "q", type: "bytes32" },
      { name: "limit", type: "bytes32" },
      { name: "proof", type: "bytes" },
    ],
    outputs: [{ name: "id", type: "uint256" }],
  },
  {
    type: "function",
    name: "disclose",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "uint256" },
      { name: "viewer", type: "address" },
    ],
    outputs: [],
  },
  { type: "function", name: "roll", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "clearStep", stateMutability: "nonpayable", inputs: [{ name: "id", type: "uint64" }], outputs: [] },
  {
    type: "function",
    name: "settle",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "uint64" },
      { name: "cleartexts", type: "bytes" },
      { name: "proof", type: "bytes" },
    ],
    outputs: [],
  },
  { type: "function", name: "abort", stateMutability: "nonpayable", inputs: [{ name: "id", type: "uint64" }], outputs: [] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [{ name: "ids", type: "uint256[]" }], outputs: [] },
  { type: "function", name: "claimRefund", stateMutability: "nonpayable", inputs: [{ name: "id", type: "uint256" }], outputs: [] },
  { type: "function", name: "claimShortfall", stateMutability: "nonpayable", inputs: [{ name: "id", type: "uint256" }], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }], outputs: [] },
  {
    type: "event",
    name: "Submitted",
    inputs: [
      { name: "id", type: "uint256", indexed: true },
      { name: "batch", type: "uint64", indexed: true },
      { name: "owner", type: "address", indexed: true },
      { name: "buy", type: "bool", indexed: false },
    ],
  },
] as const;

/**
 * Exact ABI matching contracts/src/ConfidentialWBNB.sol (OZ ERC7984ERC20Wrapper v0.5.3 + depositAndWrap).
 */
export const CONFIDENTIAL_WBNB_ABI = [
  {
    type: "function",
    name: "depositAndWrap",
    stateMutability: "payable",
    inputs: [{ name: "to", type: "address" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "wrap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "unwrap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "encryptedAmount", type: "bytes32" },
      { name: "inputProof", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "finalizeUnwrap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "burntAmount", type: "bytes32" },
      { name: "cleartextAmount", type: "uint64" },
      { name: "decryptionProof", type: "bytes" },
    ],
    outputs: [],
  },
  { type: "function", name: "rate", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
  { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  {
    type: "function",
    name: "confidentialBalanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "setOperator",
    stateMutability: "nonpayable",
    inputs: [
      { name: "operator", type: "address" },
      { name: "until", type: "uint48" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "isOperator",
    stateMutability: "view",
    inputs: [
      { name: "holder", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const USDC_MOCK_ABI = [
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const ACL_HOST_ABI = [
  {
    type: "function",
    name: "persistAllowed",
    stateMutability: "view",
    inputs: [
      { name: "handle", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "isAllowed",
    stateMutability: "view",
    inputs: [
      { name: "handle", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "delegateForUserDecryption",
    stateMutability: "nonpayable",
    inputs: [
      { name: "delegate", type: "address" },
      { name: "contractAddress", type: "address" },
      { name: "expirationDate", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "revokeDelegationForUserDecryption",
    stateMutability: "nonpayable",
    inputs: [
      { name: "delegate", type: "address" },
      { name: "contractAddress", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "getUserDecryptionDelegationExpirationDate",
    stateMutability: "view",
    inputs: [
      { name: "delegator", type: "address" },
      { name: "delegate", type: "address" },
      { name: "contractAddress", type: "address" },
    ],
    outputs: [{ name: "", type: "uint64" }],
  },
  {
    type: "function",
    name: "isHandleDelegatedForUserDecryption",
    stateMutability: "view",
    inputs: [
      { name: "delegator", type: "address" },
      { name: "delegate", type: "address" },
      { name: "contractAddress", type: "address" },
      { name: "handle", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const WRAPPER_REGISTRY_ABI = [
  {
    type: "function",
    name: "isConfidentialTokenValid",
    stateMutability: "view",
    inputs: [{ name: "confidentialToken", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const COMPLIANCE_ATTESTER_ABI = [
  {
    type: "function",
    name: "MARKET",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "proveBestExecution",
    stateMutability: "nonpayable",
    inputs: [
      { name: "market", type: "address" },
      { name: "orderId", type: "uint256" },
      { name: "verifier", type: "address" },
    ],
    outputs: [{ name: "attestationId", type: "bytes32" }],
  },
  {
    type: "function",
    name: "proveFillAtLeast",
    stateMutability: "nonpayable",
    inputs: [
      { name: "market", type: "address" },
      { name: "orderId", type: "uint256" },
      { name: "minLots", type: "uint64" },
      { name: "verifier", type: "address" },
    ],
    outputs: [{ name: "attestationId", type: "bytes32" }],
  },
  {
    type: "function",
    name: "attestationHandle",
    stateMutability: "view",
    inputs: [{ name: "attestationId", type: "bytes32" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "totalAttestations",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "getAttestation",
    stateMutability: "view",
    inputs: [{ name: "attestationId", type: "bytes32" }],
    outputs: [
      {
        name: "v",
        type: "tuple",
        components: [
          { name: "market", type: "address" },
          { name: "orderId", type: "uint256" },
          { name: "batchId", type: "uint64" },
          { name: "owner", type: "address" },
          { name: "verifier", type: "address" },
          { name: "kind", type: "uint8" },
          { name: "threshold", type: "uint64" },
          { name: "clearingPrice", type: "uint64" },
          { name: "issuedAtBlock", type: "uint64" },
          { name: "passedHandle", type: "bytes32" },
        ],
      },
    ],
  },
] as const;
