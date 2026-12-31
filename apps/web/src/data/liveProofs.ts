import type { Address, Hex } from "viem";

export interface LiveOrderProof {
  label: string;
  owner: Address;
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
  limitPrice: number;
  orderId: number;
  txHash: Hex;
  blockNumber: number;
  gasUsed: string;
  encryptMs: number;
}

export interface LiveKeeperActionProof {
  kind: string;
  txHash?: Hex;
  orderIds?: number[];
  reason?: string;
}

export interface LiveScenarioBatchProof {
  id: "A" | "B" | "C" | "E" | "F";
  name: string;
  batchId: number;
  ladderId: Hex;
  closeAt: number;
  clearingPrice?: number;
  finalState: number;
  rollTx?: Hex | null;
  orderSourceLabel?: string;
  externalDecryptSummary?: string;
  orders: LiveOrderProof[];
  result: {
    ok: boolean;
    k: number;
    volume: number;
    buyersRationed: boolean;
    priority: number;
    level: number;
  };
  handles: Hex[];
  keeperActions: LiveKeeperActionProof[];
}

export interface LiveDisclosureProof {
  name: string;
  batchId: number;
  orderId: number;
  owner: Address;
  auditor: Address;
  stranger: Address;
  discloseTx: Hex;
  handles: {
    limit: Hex;
    requested: Hex;
    q: Hex;
    need: Hex;
    escrow: Hex;
    fill: Hex;
    payment: Hex;
    refund: Hex;
  };
  aclChecksOnFillHandle: {
    aclContract: Address;
    owner: boolean;
    auditor: boolean;
    stranger: boolean;
  };
  ownerDecrypted: {
    limit: number;
    requested: number;
    q: number;
    need: number;
    escrow: number;
    fill: number;
    payment: number;
    refund: number;
  };
  ownerDecryptMs: number;
  auditorDecrypted: {
    limit: number;
    requested: number;
    q: number;
    need: number;
    escrow: number;
    fill: number;
    payment: number;
    refund: number;
  };
  auditorDecryptMs: number;
  strangerRejection: {
    mechanism: string;
    error: string;
  };
  priceImprovement: {
    limitPriceUsd: number;
    clearingPriceUsd: number;
    improvementPerLotUsd: number;
    totalSavingsRawUsdc: number;
    improvementPct: number;
  };
}

export interface LiveRevocableDelegationProof {
  name: string;
  aclContract: Address;
  tokenContract: Address;
  delegator: Address;
  delegate: Address;
  balanceHandleChecked: Hex;
  delegateTx: Hex;
  delegateBlockNumber: number;
  delegateGasUsed: string;
  expirationAfterDelegate: number;
  isHandleDelegatedAfterGrant: boolean;
  revokeTx: Hex;
  revokeBlockNumber: number;
  revokeGasUsed: string;
  expirationAfterRevoke: number;
  isHandleDelegatedAfterRevoke: boolean;
}

export interface LiveComplianceAttesterProof {
  attesterAddress: Address;
  orderId: number;
  batchId: number;
  clearingPriceUsd: number;
  owner: Address;
  verifier: Address;
  stranger: Address;
  discloseTx: Hex;
  verifierDecryptMs: number;
  bestExecution: {
    attestationId: Hex;
    txHash: Hex;
    blockNumber: number;
    passedHandle: Hex;
    verifierDecrypted: boolean;
  };
  fillAtLeast50: {
    attestationId: Hex;
    txHash: Hex;
    blockNumber: number;
    minLots: number;
    passedHandle: Hex;
    verifierDecrypted: boolean;
  };
  aclIsolation: {
    verifierOnBestExecAttestation: boolean;
    verifierOnFillAtLeastAttestation: boolean;
    verifierOnRawOrderFill: boolean;
    verifierOnRawOrderLimit: boolean;
    strangerOnBestExecAttestation: boolean;
    ownerOnBestExecAttestation: boolean;
  };
}

export interface LiveRollingAnchorStep {
  name: string;
  batchId: number;
  sourceBefore: number;
  ladderId: Hex;
  centerBefore: number;
  result: {
    ok: boolean;
    k: number;
    clearingPrice: number;
    volume: number;
    buyersRationed: boolean;
    priority: number;
    level: number;
  };
  latestSettledBefore: number;
  latestSettledAfter: number;
  settleTx: Hex | null;
}

export interface LiveRollingLadderProof {
  minAnchorVolume: number;
  initialLatestSettled: number;
  finalLatestSettled: number;
  trajectorySummary: string;
  anchorBatches: LiveRollingAnchorStep[];
  postAnchorOpenedBatch: {
    batchId: number;
    source: number;
    ladderId: Hex;
    centerPrice: number;
    minPrice: number;
    maxPrice: number;
    rollTx: Hex | null;
  };
}

export interface LiveV6DynamicBatchProof {
  batchId: number;
  orderId: number;
  owner: Address;
  txHash: Hex;
  settleTx: Hex | null;
  ladderCenterUsd: number;
  limitLevel: number;
  limitPriceUsd: number;
  clearingPriceUsd: number;
  encryptMs: number;
  decryptMs: number;
  bidCount: number;
  askCount: number;
  result: {
    ok: boolean;
    k: number;
    volume: number;
    buyersRationed: boolean;
    priority: number;
    level: number;
  };
  orderHandles: {
    limit: Hex;
    q: Hex;
    fill: Hex;
    payment: Hex;
    refund: Hex;
  };
  decrypted: {
    limit: number;
    q: number;
    fill: number;
    payment: number;
    refund: number;
    priceImprovementPerBnbUsd: number;
    priceImprovementPct: number;
  };
  publicAttackerBounds: {
    minFeasibleLots: number;
    maxFeasibleLots: number;
    intervalWidthLots: number;
    exactExtractionPossible: boolean;
  };
}

export interface LiveChain97ProofBundle {
  generatedAt: string;
  chainId: number;
  marketAddress: Address;
  cwBnbAddress: Address;
  cUsdcAddress: Address;
  aclHostAddress: Address;
  wrapperRegistryAddress: Address;
  attesterAddress: Address;
  relayerUrl: string;
  latestLadderCenterUsd: number;
  totalDisclosedDemoOrders: number;
  separateTestOrdersCount: number;
  demoParticipantsDisclosure: {
    note: string;
    keeper: Address;
    buyers: Array<{ label: string; address: Address }>;
    sellers: Array<{ label: string; address: Address }>;
    auditor: Address;
    stranger: Address;
  };
  batches: LiveScenarioBatchProof[];
  disclosure: LiveDisclosureProof | null;
  revocableDelegation: LiveRevocableDelegationProof | null;
  complianceAttester: LiveComplianceAttesterProof;
  rollingLadderProof: LiveRollingLadderProof;
  v6DynamicChallenge: {
    walletAttribution: string;
    crossBatchHandleReuseCount: number;
    batches: LiveV6DynamicBatchProof[];
  };
}

export const LIVE_CHAIN_97_PROOFS: LiveChain97ProofBundle = {
  generatedAt: "2026-12-31T00:37:17.387Z",
  chainId: 97,
  marketAddress: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E",
  cwBnbAddress: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4",
  cUsdcAddress: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  aclHostAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  wrapperRegistryAddress: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  attesterAddress: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa",
  relayerUrl: "https://relayer.testnet.zama.org",
  latestLadderCenterUsd: 606,
  totalDisclosedDemoOrders: 68,
  separateTestOrdersCount: 3,
  demoParticipantsDisclosure: {
    note: "68 verification & demo-MM orders were submitted by our 6 explicitly disclosed, side-separated testnet demo wallets (3 buyers, 3 sellers), and 3 orders (#17 in v5 Batch #9, #59 in v6 Batch #20, #65 in v6 Batch #22) were submitted by separate test wallets (ours, outside the 6 demo-MM wallets) to verify single-order live settlement and dynamic CSPRNG backfill.",
    keeper: "0xDb3908dc34a6922300076C40511F9321aB883D57",
    buyers: [
      {
        label: "demo-buyer-1",
        address: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
      },
      {
        label: "demo-buyer-2",
        address: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0",
      },
      {
        label: "demo-buyer-3",
        address: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D",
      },
    ],
    sellers: [
      {
        label: "demo-seller-1",
        address: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80",
      },
      {
        label: "demo-seller-2",
        address: "0x8145d89A6bae021D746676c8a91717F880164671",
      },
      {
        label: "demo-seller-3",
        address: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663",
      },
    ],
    auditor: "0x9bF4dFD9e838490901dC9c74ACD3e66b8955Ef29",
    stranger: "0x10C25228C0c1985D7cCAfd316AAacc709265D9FA",
  },
  batches: [
    {
      id: "A",
      name: "Two-Sided Uniform Clearing with Price Improvement",
      batchId: 3,
      ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
      closeAt: 1797677658,
      clearingPrice: 603,
      finalState: 5,
      rollTx: "0x5d8b392ab3077ed41287ba9e12a769987b3b8bb786a91e997cf8325fee145436",
      orders: [
        {
          label: "demo-buyer-1",
          owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
          side: "buy",
          lots: 100,
          limitLevel: 20,
          limitPrice: 612,
          orderId: 5,
          txHash: "0x181438ecc95e71665b9b9d0983c307de1e52c43fc72f50ca34486ae2d3430714",
          blockNumber: 149372577,
          gasUsed: "5980189",
          encryptMs: 15422,
        },
        {
          label: "demo-buyer-2",
          owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0",
          side: "buy",
          lots: 120,
          limitLevel: 19,
          limitPrice: 609,
          orderId: 2,
          txHash: "0x03a2918f47d24494b761814b3e193f824142786fd1b2c5e06f1546925f5f7b12",
          blockNumber: 149372576,
          gasUsed: "5855874",
          encryptMs: 4480,
        },
        {
          label: "demo-buyer-3",
          owner: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D",
          side: "buy",
          lots: 150,
          limitLevel: 17,
          limitPrice: 603,
          orderId: 4,
          txHash: "0x3d0f54d41d46a62c61beb8b8f7bd68cc7ce9d12ff7d15646587e786dbb2ba778",
          blockNumber: 149372576,
          gasUsed: "5980209",
          encryptMs: 4723,
        },
        {
          label: "demo-seller-1",
          owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80",
          side: "sell",
          lots: 100,
          limitLevel: 14,
          limitPrice: 594,
          orderId: 3,
          txHash: "0xecbb53ce1004e7bd52e22378ce1833335f809deb28ea109ea61334c57adbd94c",
          blockNumber: 149372576,
          gasUsed: "4666590",
          encryptMs: 5550,
        },
        {
          label: "demo-seller-2",
          owner: "0x8145d89A6bae021D746676c8a91717F880164671",
          side: "sell",
          lots: 120,
          limitLevel: 15,
          limitPrice: 597,
          orderId: 6,
          txHash: "0x8d62aa7938a9d06e853b5d4b448e3d16e8686ea331b8775362f1ed082ad67c78",
          blockNumber: 149372577,
          gasUsed: "4790954",
          encryptMs: 4950,
        },
        {
          label: "demo-seller-3",
          owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663",
          side: "sell",
          lots: 150,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 7,
          txHash: "0xa93cb4fd22101bbd80fe6652529655a9e0f326a692b1e6f46c617e740564ae78",
          blockNumber: 149372577,
          gasUsed: "4790954",
          encryptMs: 4343,
        },
      ],
      result: {
        ok: true,
        k: 17,
        volume: 370,
        buyersRationed: true,
        priority: 220,
        level: 370,
      },
      handles: [
        "0xcdf26436a1d33a17509e8e5a848904907c7970ae63ff00000000000000610000",
        "0xe6906b006bd4698b96af22e6082420df2efd01f0c4ff00000000000000610200",
        "0x15dd12ac9c4428bbcee25d32aff34493a0c70ebf7fff00000000000000610500",
        "0x92e8bf3700577ba4f3fb36c17f09f966360c5b8da0ff00000000000000610000",
        "0xc49aa14ab3a595c391618861e262481660b3a166a5ff00000000000000610500",
        "0x679be89d029998709cc1aee32d2bdcb0113b0c947aff00000000000000610500",
      ],
      keeperActions: [
        {
          kind: "clearStep",
          txHash: "0xb3940f560cfe51d0221dea37052cff5b497957ea7cf04726270b06e6203d8c33",
        },
        {
          kind: "withdraw",
          txHash: "0x677878c90908f9371e3dc14436945ad725048294361574ed422bb71466abc461",
        },
        {
          kind: "clearStep",
          txHash: "0x621e03527633ca2fed406bb3ee099498ab35d8f8dc86a3cdb9a0582b6d12c5bc",
        },
        {
          kind: "withdraw",
          txHash: "0x362560ab38b16c28334fccb01256199f9d20eef413d02eef3f08c88b044ccd3c",
        },
        {
          kind: "clearStep",
          txHash: "0xafc7eea036538b7e5a4ca6955330a723ab60eb956091573178aa002cb37e3fa6",
        },
        {
          kind: "clearStep",
          txHash: "0xc449360259b80c05c0e7fd4cb6c348f992748db1027836b7c70f78f8d082febc",
        },
        {
          kind: "clearStep",
          txHash: "0xf98f0d69fdd27b85f16c13b85dadf297ccbc6426626ce9ddd716b357b6e19542",
        },
        {
          kind: "withdraw",
          txHash: "0xc07bef928f7372c901e03e7c9c526faa338e347191d21b88d9139db93b8b3297",
        },
        {
          kind: "clearStep",
          txHash: "0xcca1283f681c045ea3125f9058a98811872b40525acf4c3cc020a813da777800",
        },
        {
          kind: "settle",
          txHash: "0x7262cbc8ad2f5b26a12263c8326612f900fe852a322988ddc43e83c09d7b7c54",
        },
        {
          kind: "claim",
          txHash: "0x86b9d12387f7d53a727c2dcc813a42c76b31d7811109f453485de07931be4558",
          orderIds: [2, 3, 4, 5, 6, 7],
        },
        {
          kind: "withdraw",
          txHash: "0x1eef78ab31088fdaea0f176f6c75b0bc8c20ca44d4a4efc376f18bc618a783e0",
        },
      ],
    },
    {
      id: "B",
      name: "Marginal-Tier Pro-Rata Rationing (289/447, Zero Dust)",
      batchId: 5,
      ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
      closeAt: 1797677856,
      clearingPrice: 606,
      finalState: 5,
      rollTx: "0x938a9d1d3b96f4fb9f904d107bf5dd81c7f675fab0847e260a96152817f1e83e",
      orders: [
        {
          label: "demo-buyer-1",
          owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
          side: "buy",
          lots: 101,
          limitLevel: 18,
          limitPrice: 606,
          orderId: 9,
          txHash: "0x2d5685bab0c5e10b143b444978c3432616c01a5ca501ccf888c000808b41dc5d",
          blockNumber: 149373018,
          gasUsed: "5980185",
          encryptMs: 5374,
        },
        {
          label: "demo-buyer-2",
          owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0",
          side: "buy",
          lots: 149,
          limitLevel: 18,
          limitPrice: 606,
          orderId: 8,
          txHash: "0x8bf8f8736ead245a2a414e4ad47f20f1cf3fba435703e84736573b2a11d1a95a",
          blockNumber: 149373018,
          gasUsed: "5855898",
          encryptMs: 5026,
        },
        {
          label: "demo-buyer-3",
          owner: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D",
          side: "buy",
          lots: 197,
          limitLevel: 18,
          limitPrice: 606,
          orderId: 11,
          txHash: "0x98409890ce73cc77bc83c066baa03596440f58ad1bde6ce580f422ea4c41bdcb",
          blockNumber: 149373018,
          gasUsed: "5980209",
          encryptMs: 5007,
        },
        {
          label: "demo-seller-1",
          owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80",
          side: "sell",
          lots: 89,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 12,
          txHash: "0xd6219396f06143971030dfa0425efef61b5f0487675189818fe32bb1e38e2092",
          blockNumber: 149373018,
          gasUsed: "4790942",
          encryptMs: 4910,
        },
        {
          label: "demo-seller-2",
          owner: "0x8145d89A6bae021D746676c8a91717F880164671",
          side: "sell",
          lots: 97,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 10,
          txHash: "0xa6cdc2558d200267315d53c350fe54dc146c89efcbb63d351889879a61698001",
          blockNumber: 149373018,
          gasUsed: "4666614",
          encryptMs: 4818,
        },
        {
          label: "demo-seller-3",
          owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663",
          side: "sell",
          lots: 103,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 13,
          txHash: "0xe2aa5683779bc19d20e4361b63b83575cc4dde9d5a0c5cdef0b9bb79eef946db",
          blockNumber: 149373018,
          gasUsed: "4790942",
          encryptMs: 4838,
        },
      ],
      result: {
        ok: true,
        k: 18,
        volume: 289,
        buyersRationed: true,
        priority: 0,
        level: 447,
      },
      handles: [
        "0x993b0047d7888257020385e5a91dcfa3ef3e262e8fff00000000000000610000",
        "0x0edfdbd7a06e7be98c597e53e7071bb32c505a1eb3ff00000000000000610200",
        "0xfd4e3404f979b86b9a91699ee4121a58b121487151ff00000000000000610500",
        "0x79a24da462323fc069915933fc8484b68d4d914a4bff00000000000000610000",
        "0xf9284d10c94b9cb60ab5b4ca0e6667af0da7dcf972ff00000000000000610500",
        "0x2cb29a38c7ab599979046a3255f0500b6ead372a24ff00000000000000610500",
      ],
      keeperActions: [
        {
          kind: "clearStep",
          txHash: "0x49e7eed27ca1a54cd01f3ed0b4f04748e11cb71570f0e7c40ed584b289a884ee",
        },
        {
          kind: "withdraw",
          txHash: "0x7dd3900f9927cdd56a02ea602e4068fa482c9891fef996a32524cfebc575be3d",
        },
        {
          kind: "clearStep",
          txHash: "0x4fd86cf53a4b2d3f7ca683fad87104fc981716cd37d10f5b43322b1186f1ec95",
        },
        {
          kind: "withdraw",
          txHash: "0xace40491f80be0b8a5e7e489d360884725239906dd10b64ee161693b9249e2ac",
        },
        {
          kind: "clearStep",
          txHash: "0xf679380e0834adb7a23b1fd19c8c034c7fbaba5421cabba2c8400fe8d90268bd",
        },
        {
          kind: "clearStep",
          txHash: "0xae2c369c5620251c86713d5fbdc635f1ee43c1f25c5a00012d1607e2905f643a",
        },
        {
          kind: "clearStep",
          txHash: "0xce2174e68deca0bc18844b6108d55f0cdad422477d4d4502a283df30e7008495",
        },
        {
          kind: "withdraw",
          txHash: "0x855a5091121d0fedd8f41a77eab92d6f62f22671afacd92453de290462a1a1ef",
        },
        {
          kind: "clearStep",
          txHash: "0x31e1a6387676ab52ed13a36d22c021c64af4ce35779859924551e9550281eaa6",
        },
        {
          kind: "settle",
          txHash: "0xf02b17ab8b5207238fa77772e6a1a78981a2c17e36beb2f2f2a7a79c880003c3",
        },
        {
          kind: "claim",
          txHash: "0x89499e94694d09125b42f6d078561b1eb7cb45feba5c7b1e9abc5326ed79a437",
          orderIds: [10, 12, 13],
        },
        {
          kind: "claim",
          txHash: "0xd1832b8071f897935f8e8c173ad81d62a0f086acf3373f37389fcef0b2d02da7",
          orderIds: [8, 9],
        },
        {
          kind: "claim",
          txHash: "0x5aa9d14fc2c906a728be75263c567db95d53d60612b166a3a61813429be7ea36",
          orderIds: [11],
        },
        {
          kind: "withdraw",
          txHash: "0x8414894674d3fe0e8de9fe23fcd673424e5ac41af3fe1c94e5d247cb9a3e863b",
        },
      ],
    },
    {
      id: "C",
      name: "Sub-Quorum Zero-HCU Fast-Cancel (REFUNDING)",
      batchId: 7,
      ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
      closeAt: 1797678032,
      finalState: 4,
      rollTx: "0xb1ba4f385dcbca850b6a9f10ae5c4d5e515dd8d8385509751ad749344a213655",
      orders: [
        {
          label: "demo-buyer-1",
          owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
          side: "buy",
          lots: 50,
          limitLevel: 18,
          limitPrice: 606,
          orderId: 14,
          txHash: "0x4db5dae5bd7ed8cf79112e5806c14f97a42fec5ddea53616d9061a5f890fa6c8",
          blockNumber: 149373409,
          gasUsed: "5855886",
          encryptMs: 5754,
        },
        {
          label: "demo-buyer-2",
          owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0",
          side: "buy",
          lots: 60,
          limitLevel: 17,
          limitPrice: 603,
          orderId: 15,
          txHash: "0x29074c510c068d9134e39fec44601777f32e857ce4f972976cef4001583edf7c",
          blockNumber: 149373409,
          gasUsed: "5980209",
          encryptMs: 5046,
        },
        {
          label: "demo-seller-1",
          owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80",
          side: "sell",
          lots: 50,
          limitLevel: 15,
          limitPrice: 597,
          orderId: 16,
          txHash: "0xd589fe0620667b83f18bbcf182a8df5d06552da390529b4271c64189583a19d9",
          blockNumber: 149373410,
          gasUsed: "4666642",
          encryptMs: 4877,
        },
      ],
      result: {
        ok: false,
        k: 0,
        volume: 0,
        buyersRationed: false,
        priority: 0,
        level: 0,
      },
      handles: [],
      keeperActions: [
        {
          kind: "clearStep",
          txHash: "0x2072bf9c6a954716927cc4c76cd983f480162d04bf80df2cbc4cf09151d8eac7",
        },
        {
          kind: "withdraw",
          txHash: "0xb674a8cb0f03e916163902303b0e3f6cf9053fa0fd607be592ddac981106d6d0",
        },
        {
          kind: "claimRefund",
          txHash: "0x301cf4c7a66a45d921f95787c0f284ae219d15b278412a9185c57829f8970d70",
          orderIds: [14],
        },
        {
          kind: "claimRefund",
          txHash: "0x25cd769e130b854df62b31c677551ec62c2ab67bcb9d5acc470c66acf9004fec",
          orderIds: [15],
        },
        {
          kind: "claimRefund",
          txHash: "0x43e3b34774c8bc61598ee0fca5563c3ac86a8bbda831a15175a492f786c23bea",
          orderIds: [16],
        },
      ],
    },
    {
      id: "E",
      name: "Instant-Counterparty Demo MM + Separate Test Wallet (Ours, #17)",
      batchId: 9,
      ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
      closeAt: 1797678657,
      clearingPrice: 600,
      finalState: 5,
      orderSourceLabel: "1 separate test wallet (ours) outside 6 demo-MM wallets + 5 event-triggered demo MM backfills",
      externalDecryptSummary:
        "Order #17 (0x120F...0443, separate test wallet — ours) EIP-712 userDecrypt (16,406 ms): limit=L19 ($609), fill=50/50 lots, payment=30,000 raw cUSDC, refund=450 raw cUSDC (+$9/BNB = +1.48% price improvement).",
      orders: [
        {
          label: "separate-test-wallet-ours",
          owner: "0x120F3C9D46EC5fd8CB9714217510d816261b0443",
          side: "buy",
          lots: 50,
          limitLevel: 19,
          limitPrice: 609,
          orderId: 17,
          txHash: "0xd96343399fa7ca21e96d42be3770875b1458e4c8f6c06c446869009cd802a125",
          blockNumber: 149374833,
          gasUsed: "5855886",
          encryptMs: 15679,
        },
        {
          label: "demo-buyer-1",
          owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
          side: "buy",
          lots: 80,
          limitLevel: 17,
          limitPrice: 603,
          orderId: 18,
          txHash: "0x3869576060357ff26bc33d81754bcd7dc7187e9fa3a6e7149d390442da8408bb",
          blockNumber: 149374836,
          gasUsed: "5855886",
          encryptMs: 0,
        },
        {
          label: "demo-buyer-2",
          owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0",
          side: "buy",
          lots: 90,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 19,
          txHash: "0x56f179016a70f204aeb2fdbd22aa0b8e42b26eb3ea36559a1260772a7b6b8410",
          blockNumber: 149374836,
          gasUsed: "5980209",
          encryptMs: 0,
        },
        {
          label: "demo-seller-1",
          owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80",
          side: "sell",
          lots: 80,
          limitLevel: 15,
          limitPrice: 597,
          orderId: 20,
          txHash: "0x07170b3b698078870f1c87303a2ad097eb71f6098de90ad32c941b49576797d0",
          blockNumber: 149374836,
          gasUsed: "4666642",
          encryptMs: 0,
        },
        {
          label: "demo-seller-2",
          owner: "0x8145d89A6bae021D746676c8a91717F880164671",
          side: "sell",
          lots: 90,
          limitLevel: 16,
          limitPrice: 600,
          orderId: 21,
          txHash: "0x4d827029187ff9fba60486087395df8825932fe401f9c79829f4d4bc3fdb9d9f",
          blockNumber: 149374836,
          gasUsed: "4790942",
          encryptMs: 0,
        },
        {
          label: "demo-seller-3",
          owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663",
          side: "sell",
          lots: 100,
          limitLevel: 17,
          limitPrice: 603,
          orderId: 22,
          txHash: "0x4c84f0af2f88a2a545e0671e530860982c4c5cfd8b36a1e99ebad23bcf5a1540",
          blockNumber: 149374836,
          gasUsed: "4790942",
          encryptMs: 0,
        },
      ],
      result: {
        ok: true,
        k: 16,
        volume: 170,
        buyersRationed: true,
        priority: 130,
        level: 220,
      },
      handles: [
        "0x2efbf9b064728f056ddb66e3d15362f322173336afff00000000000000610000",
        "0x825abdad5591abf18d6844e62cf5eed9a73e99bf88ff00000000000000610200",
        "0x251d09d9f8129cecdb718b12e4d8dd8d8d155bbb2eff00000000000000610500",
        "0xa722c50fe49fb5a6f16ebe6aefb313bc43efb9f710ff00000000000000610000",
        "0x69cb44458dc453e6df6b10cb302d7fa68cf0c6a674ff00000000000000610500",
        "0x734ed2e83283550c4e292fec341b9afa0f843cbe06ff00000000000000610500",
      ],
      keeperActions: [
        {
          kind: "settle",
          txHash: "0x2fdd7a3cb7c5dfb3f5665c503b10cf1bdc16cd031da04bd39ce2911782db5165",
        },
        {
          kind: "claim",
          txHash: "0xa0801d35778c72689a6b3e8f572d2b506f5f1d79ab7cc9e88d2f91bcd7b12e90",
          orderIds: [20, 21, 22],
        },
        {
          kind: "claim",
          txHash: "0x2f25bb54732c028a74c898b489ca501f9a181281faf9d40480d1fd19d7f11c4d",
          orderIds: [17, 18],
        },
        {
          kind: "claim",
          txHash: "0x640ec6a8cf1554eb07821c478d44341cbce3b8db83cf7a810fc74dd1133ecce1",
          orderIds: [19],
        },
      ],
    },
    {
      id: "F",
      name: "18-Order Multi-Tick Multi-Chunk Stress Test (O(1) 6-Step Clearing)",
      batchId: 11,
      ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
      closeAt: 1798040225,
      clearingPrice: 603,
      finalState: 5,
      rollTx: "0x459bceed2608d8eaff99a2e30dcf03cbcc635130e83485600909cee4fa092041",
      orderSourceLabel: "18 orders across 6 explicitly disclosed demo wallets (9 bids L17–L19, 9 asks L15–L17)",
      externalDecryptSummary:
        "All 18 encrypted orders had identical 484-byte calldata. Autonomous 90.4 MB RSS keeper executed O(1) 6 clearSteps + Relayer v2 KMS settle (k*=17 $603, T=220, buyers rationed 55/120 at marginal L17) + 7 HCU-safe multi-chunk claims ([6,3] full sells + [2,2,2,2,1] rationed buys).",
      orders: [
        { label: "demo-buyer-2", owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0", side: "buy", lots: 25, limitLevel: 19, limitPrice: 609, orderId: 23, txHash: "0x44809e91be13d6e719f419c6c5202d0d1bd72b6b990c4e149d74564018a0af7b", blockNumber: 150176793, gasUsed: "5855874", encryptMs: 4198 },
        { label: "demo-seller-2", owner: "0x8145d89A6bae021D746676c8a91717F880164671", side: "sell", lots: 30, limitLevel: 15, limitPrice: 597, orderId: 24, txHash: "0x82fba3ca8cf7c073ec7a46c7914cdaad50c3a655f2895c7e9d7bbbd0b72fedb8", blockNumber: 150176793, gasUsed: "4666614", encryptMs: 4071 },
        { label: "demo-buyer-1", owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1", side: "buy", lots: 30, limitLevel: 19, limitPrice: 609, orderId: 25, txHash: "0x8eab3363ee81cd64b9346ba8af2825a33f79b16a842956f05714c4e5da4558d6", blockNumber: 150176793, gasUsed: "5980209", encryptMs: 15367 },
        { label: "demo-seller-3", owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663", side: "sell", lots: 20, limitLevel: 15, limitPrice: 597, orderId: 26, txHash: "0x0efbe3334600738536454b85492f0071b2a3ccd4d35bdab474f2567b583125f0", blockNumber: 150176793, gasUsed: "4790930", encryptMs: 4016 },
        { label: "demo-seller-1", owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80", side: "sell", lots: 25, limitLevel: 15, limitPrice: 597, orderId: 27, txHash: "0x6bec0b8b17d00d636389200d0f466c6ccb3e1203c85af2362ce579963208a3bc", blockNumber: 150176793, gasUsed: "4790942", encryptMs: 4379 },
        { label: "demo-buyer-3", owner: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D", side: "buy", lots: 20, limitLevel: 19, limitPrice: 609, orderId: 28, txHash: "0x9699193de5306d61cfb06dd0427e58187f2b3ffe947d9db4f9c39a68b341c792", blockNumber: 150176793, gasUsed: "5980209", encryptMs: 5070 },
        { label: "demo-seller-1", owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80", side: "sell", lots: 25, limitLevel: 16, limitPrice: 600, orderId: 29, txHash: "0x2de53dd2391e780b474a50b1d09b15bf215f569094c930def0600b7261f86148", blockNumber: 150176796, gasUsed: "4790946", encryptMs: 5092 },
        { label: "demo-buyer-2", owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0", side: "buy", lots: 30, limitLevel: 18, limitPrice: 606, orderId: 30, txHash: "0x74e2b4fa18a583f4dc4e9bf8856433ae86e394cf74a3b89ced034ae14671f225", blockNumber: 150176796, gasUsed: "5980185", encryptMs: 4604 },
        { label: "demo-seller-2", owner: "0x8145d89A6bae021D746676c8a91717F880164671", side: "sell", lots: 20, limitLevel: 16, limitPrice: 600, orderId: 31, txHash: "0xc1f42e8bc16f446a731be0a4778930d8c7a0ae4c623fc0d0c9202c127728a2e7", blockNumber: 150176796, gasUsed: "4790942", encryptMs: 4206 },
        { label: "demo-seller-3", owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663", side: "sell", lots: 25, limitLevel: 16, limitPrice: 600, orderId: 32, txHash: "0x7a7666cd9dae590c783d30eb355d4e9e34ea905834d5e65109a2c0b0b51574c7", blockNumber: 150176796, gasUsed: "4790942", encryptMs: 4127 },
        { label: "demo-buyer-1", owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1", side: "buy", lots: 25, limitLevel: 18, limitPrice: 606, orderId: 33, txHash: "0x1122f805a8dc4ecdc5da5dd0c16c51c1fba9379476f12318d80c39e95eb5d3d1", blockNumber: 150176796, gasUsed: "5980209", encryptMs: 4843 },
        { label: "demo-buyer-3", owner: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D", side: "buy", lots: 35, limitLevel: 18, limitPrice: 606, orderId: 34, txHash: "0x8d48fc2e2e974f2e45149daadc17d6fa2b106ee222b457c67745ecf624231243", blockNumber: 150176805, gasUsed: "5980189", encryptMs: 4611 },
        { label: "demo-seller-3", owner: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663", side: "sell", lots: 30, limitLevel: 17, limitPrice: 603, orderId: 35, txHash: "0x8ab062d3746f8217d67464b534cdfc91bd0ca1faf6c9951e1a93b272ce5abbe4", blockNumber: 150176806, gasUsed: "4790946", encryptMs: 4301 },
        { label: "demo-seller-1", owner: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80", side: "sell", lots: 20, limitLevel: 17, limitPrice: 603, orderId: 36, txHash: "0xe3aace27c220bb377a9da15dd52ffd8c682739c1f47934ace1ae43aaaa650f98", blockNumber: 150176806, gasUsed: "4790954", encryptMs: 4251 },
        { label: "demo-buyer-2", owner: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0", side: "buy", lots: 40, limitLevel: 17, limitPrice: 603, orderId: 37, txHash: "0x9b82d03c9e1a4dd4a7dfedc3bb15ae10c4f09854de0d663ddd03d2b610d7a2eb", blockNumber: 150176806, gasUsed: "5980209", encryptMs: 5276 },
        { label: "demo-buyer-1", owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1", side: "buy", lots: 35, limitLevel: 17, limitPrice: 603, orderId: 38, txHash: "0x71abed23c654b1e622d8514e243a9458fdc976bcba9c0d69f1b5c2333b6522ba", blockNumber: 150176806, gasUsed: "5980209", encryptMs: 4083 },
        { label: "demo-seller-2", owner: "0x8145d89A6bae021D746676c8a91717F880164671", side: "sell", lots: 25, limitLevel: 17, limitPrice: 603, orderId: 39, txHash: "0x4b27f3aabf827f02db46f8cf49027e2f97352574264a10d6ad34264ac066925a", blockNumber: 150176807, gasUsed: "4790946", encryptMs: 3957 },
        { label: "demo-buyer-3", owner: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D", side: "buy", lots: 45, limitLevel: 17, limitPrice: 603, orderId: 40, txHash: "0x2970bc05f35579a4130452fad775c22c7a41622cbab19441ef61250ff47bc064", blockNumber: 150176808, gasUsed: "5980213", encryptMs: 4225 },
      ],
      result: {
        ok: true,
        k: 17,
        volume: 220,
        buyersRationed: true,
        priority: 165,
        level: 285,
      },
      handles: [
        "0x8b0d7aef8f9c61fc8da9615e024578dcea571c0159ff00000000000000610000",
        "0x73fbe4da3f58832887bb5d3aa540a5205f7623e8cdff00000000000000610200",
        "0x1be3a9ad7a896ef6db3309236e2124d754159750f1ff00000000000000610500",
        "0x73c3bb2eccce8b68017196dd044e3a7acca7599537ff00000000000000610000",
        "0xc0b9092c18e8618ec80faf38ffe090d74debd7c410ff00000000000000610500",
        "0xc53907e804287b40e796e32feab0923ae68b72ddabff00000000000000610500",
      ],
      keeperActions: [
        { kind: "clearStep", txHash: "0xa983be06c4f3c9b3932f18434d8490974c944f5b0d97ee52123b3f9d4bf8ba41" },
        { kind: "clearStep", txHash: "0x79b2636a65eb4efa59290e86e2721dbcedb57998c3dc1abcc90f8860d6363749" },
        { kind: "clearStep", txHash: "0x4e13099cda6314091effcca214e897d52c10527e8c9bac8dc96060a2327733b1" },
        { kind: "clearStep", txHash: "0x998351620775da624d599fa4328e55b6c1070cde17bde06d134041de46dc609c" },
        { kind: "clearStep", txHash: "0x131b455fb4d3119271f559cdd31b64dec6b92f59ba52a6f651f5bd9a92e33c11" },
        { kind: "clearStep", txHash: "0x6c88118beff478ae8042dd982dc32eb6455359286845144c0afa3ce8d2581d6e" },
        { kind: "settle", txHash: "0xc94acaea8e0317dae4758dc8e6741ce1f64d5a54781a7ea979832873e28fad5a" },
        { kind: "claim", txHash: "0xb9ac0ab57e68f8c8f3fdf5b9c6595e36f272ae14a28e9e014fb9b0f844c8a289", orderIds: [24, 26, 27, 29, 31, 32] },
        { kind: "claim", txHash: "0x9316a9893c5863473dce1b6718df0ed6464f4bcc595dca205a554162587cbab0", orderIds: [35, 36, 39] },
        { kind: "claim", txHash: "0x41de568b6a2926281f57949018ba194112fcf49d3ee309318769f496b0ad07ee", orderIds: [23, 25] },
        { kind: "claim", txHash: "0x82c36017945687fd492e99185d93105442205e58a32222f5d9917911e89da024", orderIds: [28, 30] },
        { kind: "claim", txHash: "0xed35c18ed4a8f14ea3930bc834d05f9db7e61206835e88cdda23beedf7a5e055", orderIds: [33, 34] },
        { kind: "claim", txHash: "0x2564db37a169e2554a071a2cd44106df213e551ce91391cda24c2a7ca9c86f9b", orderIds: [37, 38] },
        { kind: "claim", txHash: "0xa26d972f47c7d2749a4a1425997ca3bff33a40ca9984e755c567ce5cf12dd024", orderIds: [40] },
      ],
    },
  ],
  disclosure: {
    name: "Selective Disclosure (disclose + BNB_ACL_HOST + Live userDecrypt)",
    batchId: 3,
    orderId: 5,
    owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
    auditor: "0x9bF4dFD9e838490901dC9c74ACD3e66b8955Ef29",
    stranger: "0x10C25228C0c1985D7cCAfd316AAacc709265D9FA",
    discloseTx: "0x460373270cc4c3aa5406fedd6711461ce6798b48ad86b8d3547f2c38e77644dc",
    handles: {
      limit: "0x30d9aea33b2077bb9178d6a9cda13e868e139cd49dff00000000000000610200",
      requested: "0x8fb14d37a3993bbaa4d91ef94b25cdde11cf46ab4dff00000000000000610500",
      q: "0x099f0050b50a357390cc6c3c2e41e42ef634ef9fa8ff00000000000000610500",
      need: "0x01122cb21690ba027c42c68d37c84f7fd6812d379cff00000000000000610500",
      escrow: "0x6309943ddf976a0e45ce11834989e32e625a5dad9fff00000000000000610500",
      fill: "0x08d993163bb6d516b97db6d4ae966361be3d10da76ff00000000000000610500",
      payment: "0x9404a429e4d641b42a925011d4b04f062b6865db83ff00000000000000610500",
      refund: "0xbe2564e60a97b115fc47a4a62beaed1e9d1b3f587bff00000000000000610500",
    },
    aclChecksOnFillHandle: {
      aclContract: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
      owner: true,
      auditor: true,
      stranger: false,
    },
    ownerDecrypted: {
      limit: 20,
      requested: 100,
      q: 100,
      need: 61200,
      escrow: 61200,
      fill: 100,
      payment: 60300,
      refund: 900,
    },
    ownerDecryptMs: 9281,
    auditorDecrypted: {
      limit: 20,
      requested: 100,
      q: 100,
      need: 61200,
      escrow: 61200,
      fill: 100,
      payment: 60300,
      refund: 900,
    },
    auditorDecryptMs: 7687,
    strangerRejection: {
      mechanism:
        "On-chain BNB_ACL_HOST.persistAllowed() returned false; rejected by @zama-fhe/sdk client-side ACL pre-check before KMS request",
      error:
        "Client SDK NotEntitledError (BNB_ACL_HOST.persistAllowed == false): Account 0x10C25228C0c1985D7cCAfd316AAacc709265D9FA is not entitled to decrypt encrypted value 0x08d993163bb6d516b97db6d4ae966361be3d10da76ff00000000000000610500 on contract 0xD0D4DEa970Ff4a908A964d094aCf84D79840301E.",
    },
    priceImprovement: {
      limitPriceUsd: 612,
      clearingPriceUsd: 603,
      improvementPerLotUsd: 9,
      totalSavingsRawUsdc: 900,
      improvementPct: 1.47,
    },
  },
  revocableDelegation: {
    name: "Revocable Time-Bounded IACL Delegation Lifecycle (BNB_ACL_HOST)",
    aclContract: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
    tokenContract: "0xbD875FBC6048461f703691793049Da082CeF9e78",
    delegator: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
    delegate: "0x9bF4dFD9e838490901dC9c74ACD3e66b8955Ef29",
    balanceHandleChecked: "0x9abbbf24db483c4d007de43b08c407c903a2aa58bbff00000000000000610500",
    delegateTx: "0xe905c6146cbc35e211f260e6daa0c3bb2b4e58bf245b17cfeae8191f4eed7126",
    delegateBlockNumber: 150176567,
    delegateGasUsed: "55667",
    expirationAfterDelegate: 1798126465,
    isHandleDelegatedAfterGrant: true,
    revokeTx: "0x552d63194271d8edee97432b727c650612752d8662afb541123885ec7296884d",
    revokeBlockNumber: 150176571,
    revokeGasUsed: "37923",
    expirationAfterRevoke: 0,
    isHandleDelegatedAfterRevoke: false,
  },
  complianceAttester: {
    attesterAddress: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa",
    orderId: 5,
    batchId: 3,
    clearingPriceUsd: 603,
    owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
    verifier: "0x5Ac19BEb5Ec23Aa3D02c1cdd940146827245aFA6",
    stranger: "0x10C25228C0c1985D7cCAfd316AAacc709265D9FA",
    discloseTx: "0x2b3ca36bca857a2adcdc6133578837008d229d3baf71a6ed024cd3e680b001c3",
    verifierDecryptMs: 6528,
    bestExecution: {
      attestationId: "0x184875a82ea3744e826ff303c6fabbbaa42ff470d157845ae329f37bdcefb36c",
      txHash: "0x62e568e56bea0455b4ac5f0a3b6e6f7fe0f1ae9643382c6e3795783405753a52",
      blockNumber: 151590254,
      passedHandle: "0x076cc18efe0081af6271dad0fa2021640b181e6391ff00000000000000610000",
      verifierDecrypted: true,
    },
    fillAtLeast50: {
      attestationId: "0x56fb8f84fd0e21ddf49fc762d92cdeabfb5e7b9fa8a802a2b928d5a9ca8133e1",
      txHash: "0x00cbe97fd951ca0b574f7aabc8cbd4b1aa4916292982ac7565bf3e8d747f25ae",
      blockNumber: 151590258,
      minLots: 50,
      passedHandle: "0x0a0c8d27ff37f808096c90ac5fdec7a04e5b73b536ff00000000000000610000",
      verifierDecrypted: true,
    },
    aclIsolation: {
      verifierOnBestExecAttestation: true,
      verifierOnFillAtLeastAttestation: true,
      verifierOnRawOrderFill: false,
      verifierOnRawOrderLimit: false,
      strangerOnBestExecAttestation: false,
      ownerOnBestExecAttestation: true,
    },
  },
  rollingLadderProof: {
    minAnchorVolume: 10000,
    initialLatestSettled: 0,
    finalLatestSettled: 17,
    trajectorySummary: "$600 -> $606 -> $612 -> $606 across Batches #13, #15, #17",
    anchorBatches: [
      {
        name: "Anchor Move #1 (+1% Upward Discovery)",
        batchId: 13,
        sourceBefore: 0,
        ladderId: "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32",
        centerBefore: 600,
        result: {
          ok: true,
          k: 18,
          clearingPrice: 606,
          volume: 10200,
          buyersRationed: true,
          priority: 6800,
          level: 10200,
        },
        latestSettledBefore: 0,
        latestSettledAfter: 13,
        settleTx: "0xc8a1fe1941f208a9ed1e79771679183160e946af22e06a8763c159da7cef1c9f",
      },
      {
        name: "Anchor Move #2 (+1% Continued Upward Discovery)",
        batchId: 15,
        sourceBefore: 13,
        ladderId: "0x8e35a67a6f83d3d0204b148b60daa65d903043c26912d2ea68d5134bae974aae",
        centerBefore: 606,
        result: {
          ok: true,
          k: 18,
          clearingPrice: 612,
          volume: 10500,
          buyersRationed: true,
          priority: 7000,
          level: 10500,
        },
        latestSettledBefore: 13,
        latestSettledAfter: 15,
        settleTx: "0xac2dac683d5b68e9e292250b1354e1a581667933219d59399ff48a9a438d10dc",
      },
      {
        name: "Anchor Move #3 (-1% Downward Reversal Discovery)",
        batchId: 17,
        sourceBefore: 15,
        ladderId: "0x547a4f45916df21a4b67716fbde246f59313bf2d04d1256ebd677b0be83daedb",
        centerBefore: 612,
        result: {
          ok: true,
          k: 14,
          clearingPrice: 606,
          volume: 10200,
          buyersRationed: true,
          priority: 6800,
          level: 10200,
        },
        latestSettledBefore: 15,
        latestSettledAfter: 17,
        settleTx: "0x8bf8645e4978a818e7c88bb32184e4f98f591a758ecf7896a7937e9d9671a20c",
      },
    ],
    postAnchorOpenedBatch: {
      batchId: 19,
      source: 17,
      ladderId: "0x8e35a67a6f83d3d0204b148b60daa65d903043c26912d2ea68d5134bae974aae",
      centerPrice: 606,
      minPrice: 558,
      maxPrice: 651,
      rollTx: "0x709b46d0d908e09224fad174e1911388e9011d4c8889ed9cfa0739bc13cacf96",
    },
  },
  v6DynamicChallenge: {
    walletAttribution: "Separate test wallet (ours, outside the 6 disclosed demo-MM wallets)",
    crossBatchHandleReuseCount: 0,
    batches: [
      {
        batchId: 20,
        orderId: 59,
        owner: "0x501Cc35D6CFd3438F8136a8fb7C7eC9699dd148A",
        txHash: "0x410b4f1917bd7e02dc14ee364d5c0871b5fb8f566bf07124491a72c8301f6ad2",
        settleTx: "0x3d6b467eff7d77e7ffdcc882d3cec4de8eceac827b6709d3203ce8e2f211415d",
        ladderCenterUsd: 606,
        limitLevel: 20,
        limitPriceUsd: 618,
        clearingPriceUsd: 603,
        encryptMs: 17549,
        decryptMs: 110891,
        bidCount: 3,
        askCount: 3,
        result: {
          ok: true,
          k: 15,
          volume: 2623,
          buyersRationed: false,
          priority: 2168,
          level: 4550,
        },
        orderHandles: {
          limit: "0x02ce15d1dc9d153098ab78e3a4e346da36430385b9ff00000000000000610200",
          q: "0x11852351aaaaeb59903f6eeb7f7db2d59b27964ec0ff00000000000000610500",
          fill: "0xacde36f1133143cf4212364bd84ec77b04fc5316daff00000000000000610500",
          payment: "0xf1ef5d94ab5cf845d92783307a4596260aea0f2d45ff00000000000000610500",
          refund: "0x943cbeb9755189e0b190fb332daccc26b603d9c7e5ff00000000000000610500",
        },
        decrypted: {
          limit: 20,
          q: 175,
          fill: 175,
          payment: 105525,
          refund: 2625,
          priceImprovementPerBnbUsd: 15,
          priceImprovementPct: 2.43,
        },
        publicAttackerBounds: {
          minFeasibleLots: 1,
          maxFeasibleLots: 2523,
          intervalWidthLots: 2522,
          exactExtractionPossible: false,
        },
      },
      {
        batchId: 22,
        orderId: 65,
        owner: "0x501Cc35D6CFd3438F8136a8fb7C7eC9699dd148A",
        txHash: "0x097a258844c9779694aa2ded6d54d9de87cae69aa10f86a52b57e4da94f3ac94",
        settleTx: "0xc2ee3ffbb00fd10f0a6aa9425e8ba5cbac0a3e2412bb3da8cd9353198b2e627a",
        ladderCenterUsd: 606,
        limitLevel: 19,
        limitPriceUsd: 615,
        clearingPriceUsd: 609,
        encryptMs: 4445,
        decryptMs: 18857,
        bidCount: 3,
        askCount: 3,
        result: {
          ok: true,
          k: 17,
          volume: 1387,
          buyersRationed: false,
          priority: 1095,
          level: 2686,
        },
        orderHandles: {
          limit: "0x60383c2146420b248e6a4f18a4b497a093ee53031aff00000000000000610200",
          q: "0xd356cd8e49f63d3360a03bd1ce6f29a2d33672f230ff00000000000000610500",
          fill: "0xe6c55980c2940f46b135657435e9a1731a337d5131ff00000000000000610500",
          payment: "0x37c411b9e5d13cfb52340c5c0734f3a2ee7f19ac80ff00000000000000610500",
          refund: "0x4c32408a3aed85769c87230ae44aed801b5cf2f6e7ff00000000000000610500",
        },
        decrypted: {
          limit: 19,
          q: 230,
          fill: 230,
          payment: 140070,
          refund: 1380,
          priceImprovementPerBnbUsd: 6,
          priceImprovementPct: 0.98,
        },
        publicAttackerBounds: {
          minFeasibleLots: 1,
          maxFeasibleLots: 1337,
          intervalWidthLots: 1336,
          exactExtractionPossible: false,
        },
      },
    ],
  },
};
