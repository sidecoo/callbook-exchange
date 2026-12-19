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
  id: "A" | "B" | "C";
  name: string;
  batchId: number;
  ladderId: Hex;
  closeAt: number;
  clearingPrice?: number;
  finalState: number;
  rollTx?: Hex | null;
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

export interface LiveChain97ProofBundle {
  generatedAt: string;
  chainId: number;
  marketAddress: Address;
  cwBnbAddress: Address;
  cUsdcAddress: Address;
  aclHostAddress: Address;
  relayerUrl: string;
  /**
   * Total demo orders submitted by our disclosed 6 testnet demo wallets across
   * all verification runs (including pre-run Batch #2 orders #0-#1 and instant-MM backfill),
   * so the External Testnet Orders counter never miscounts demo orders as external.
   */
  totalDisclosedDemoOrders: number;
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
}

export const LIVE_CHAIN_97_PROOFS: LiveChain97ProofBundle = {
  generatedAt: "2026-12-19T11:01:22.540Z",
  chainId: 97,
  marketAddress: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E",
  cwBnbAddress: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4",
  cUsdcAddress: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  aclHostAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  relayerUrl: "https://relayer.testnet.zama.org",
  totalDisclosedDemoOrders: 22,
  demoParticipantsDisclosure: {
    note: "All orders in these verification batches were submitted by 6 explicitly disclosed, side-separated testnet demo wallets (3 buyers, 3 sellers) to verify live FHE clearing, Relayer v2 KMS signature verification, zero-dust rationing, fast-cancel, and viewer ACL on BSC Testnet.",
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
        "On-chain BNB_ACL_HOST.persistAllowed() returned false; rejected by @zama-fhe/sdk pre-check before KMS request",
      error:
        "NotEntitledError: Account 0x10C25228C0c1985D7cCAfd316AAacc709265D9FA is not entitled to decrypt encrypted value 0x08d993163bb6d516b97db6d4ae966361be3d10da76ff00000000000000610500 on contract 0xD0D4DEa970Ff4a908A964d094aCf84D79840301E.",
    },
    priceImprovement: {
      limitPriceUsd: 612,
      clearingPriceUsd: 603,
      improvementPerLotUsd: 9,
      totalSavingsRawUsdc: 900,
      improvementPct: 1.47,
    },
  },
};
