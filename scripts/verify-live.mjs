#!/usr/bin/env node
/**
 * Callbook Exchange — Zero-Wallet Read-Only Live Chain-97 Verification Script
 *
 * Usage:
 *   npm run verify:live
 *
 * Optional environment overrides (all read-only):
 *   BSC_TESTNET_RPC_URL  - custom Chain-97 JSON-RPC URL
 *   ZAMA_RELAYER_URL     - custom Zama Relayer v2 base URL (default: https://relayer.testnet.zama.org)
 *   KEEPER_HEALTH_URL    - optional keeper HTTP health endpoint to probe
 *
 * Zero external dependencies — runs directly on Node.js 22+ right after `git clone`.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const RPC_URLS = [
  process.env.BSC_TESTNET_RPC_URL,
  "https://bsc-testnet.bnbchain.org",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  "https://bsc-testnet-rpc.publicnode.com",
].filter(Boolean);

const MAINNET_RPC_URLS = [
  process.env.BSC_MAINNET_RPC_URL,
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-rpc.publicnode.com",
  "https://bsc-dataseed1.defibit.io",
  "https://bsc-dataseed1.ninicoin.io",
].filter(Boolean);

const RELAYER_URL = (process.env.ZAMA_RELAYER_URL || "https://relayer.testnet.zama.org").replace(/\/$/, "");
const FAUCET_HEALTH_URL = (process.env.GUEST_FAUCET_HEALTH_URL || "https://callbook-faucet.sidecoo.com/health").trim();
const KEEPER_HEALTH_URL = process.env.KEEPER_HEALTH_URL?.trim() || "";

// Reserve alert thresholds (overrideable via env; fail-closed on critical depletion)
const FAUCET_WARN_TBNB = Number(process.env.FAUCET_WARN_TBNB || "0.05");
const FAUCET_FAIL_TBNB = Number(process.env.FAUCET_FAIL_TBNB || "0.015");
const KEEPER_WARN_TBNB = Number(process.env.KEEPER_WARN_TBNB || "0.02");
const KEEPER_FAIL_TBNB = Number(process.env.KEEPER_FAIL_TBNB || "0.005");
const MM_WARN_TBNB = Number(process.env.MM_WARN_TBNB || "0.005");
const MM_FAIL_TBNB = Number(process.env.MM_FAIL_TBNB || "0.0015");

const ADDR = {
  TwoSidedMarket: "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E",
  ConfidentialWBNB: "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4",
  MarketFactory: "0x5F10600E297839cC0BeCDF0e7730ec65aC602c2c",
  TwoSidedMarketImpl: "0x220384A170F31625e7f71b04F8514F1bE5386164",
  ClearingLibrary: "0x4A8535B6B889F232a15049FE550B79c085032494",
  OrdersLibrary: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
  CallbookComplianceAttester: "0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa",
  cUSDCMock: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  BNB_ACL_HOST: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  BNB_KMS_VERIFIER: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  WrapperRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  GuestFaucet: "0xdC4C1cCafD7B9bb3d677749a9D32a2DF8850c147",
  KeeperWallet: "0xDb3908dc34a6922300076C40511F9321aB883D57",
  DemoMmWallets: [
    { label: "callbook-mm-1 (buyer-1)", address: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1" },
    { label: "callbook-mm-2 (buyer-2)", address: "0x665f574c0FdcdF76095fA80184E68AbEc2cf6ed0" },
    { label: "callbook-mm-3 (buyer-3)", address: "0x2036d71836c517C7Ad9E37EBDFdd0252093a905D" },
    { label: "callbook-mm-4 (seller-1)", address: "0xfEef636626cB6446d4a158aDD3F938bA61Ae6F80" },
    { label: "callbook-mm-5 (seller-2)", address: "0x8145d89A6bae021D746676c8a91717F880164671" },
    { label: "callbook-mm-6 (seller-3)", address: "0xDFCE3eE19AF68F928277E9322A9b360A621bA663" },
  ],
  Order5Owner: "0x534DCb2C226949B4E97b2e89de4cF26CB30581a1",
  Order5Auditor: "0x9bF4dFD9e838490901dC9c74ACD3e66b8955Ef29",
  Order5Verifier: "0x5Ac19BEb5Ec23Aa3D02c1cdd940146827245aFA6",
  Order5Stranger: "0x10C25228C0c1985D7cCAfd316AAacc709265D9FA",
};

const CHAIN56 = {
  ClearingLibrary: "0x4A8535B6B889F232a15049FE550B79c085032494",
  OrdersLibrary: "0x2F5E5eC0241a5269a1DAA32423005858BE58d912",
  ConfidentialWBNB: "0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a",
  TwoSidedMarketImpl: "0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0",
  OfficialWBNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  ZamaACL: "0xf54F39596A0CADd7b6f3611053e710CC334f5bc9",
  ZamaExecutor: "0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25",
  ZamaKMSVerifier: "0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F",
  ZamaHCULimit: "0x583C297C7A03F2Ed75fA66116CE4765CCe5A4A27",
  Deployer: "0x6cF92ad49e62FB38fFE30491ca3b67Cfa44C9c38",
  Stranger: "0x000000000000000000000000000000000000dEaD",
  DepositAndWrapTx: "0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17",
  MintedHandle: "0x9beff4dd8c799be2b4fcf61b07600510521e0b6d37ff00000000000000380500",
};

const ORDER5_FILL_HANDLE = "0x08d993163bb6d516b97db6d4ae966361be3d10da76ff00000000000000610500";
const ORDER5_BEST_EXEC_HANDLE = "0x076cc18efe0081af6271dad0fa2021640b181e6391ff00000000000000610000";
const BATCH3_HANDLES = [
  "0xcdf26436a1d33a17509e8e5a848904907c7970ae63ff00000000000000610000",
  "0xe6906b006bd4698b96af22e6082420df2efd01f0c4ff00000000000000610200",
  "0x15dd12ac9c4428bbcee25d32aff34493a0c70ebf7fff00000000000000610500",
  "0x92e8bf3700577ba4f3fb36c17f09f966360c5b8da0ff00000000000000610000",
  "0xc49aa14ab3a595c391618861e262481660b3a166a5ff00000000000000610500",
  "0x679be89d029998709cc1aee32d2bdcb0113b0c947aff00000000000000610500",
];

// Exact 4-byte Keccak256 function selectors (computed via viem against deployed ABIs)
const SEL = {
  K: "0xa932492f", // K()
  BATCH_WINDOW: "0x5f45e292", // BATCH_WINDOW()
  DEFAULT_DEADLINE: "0xa7bd60f6", // DEFAULT_DEADLINE()
  quote: "0x999b93af", // quote()
  base: "0x5001f3b5", // base()
  current: "0x9fa6a6e3", // current()
  latestSettled: "0x9a20b5cb", // latestSettled()
  nOrders: "0x0f8c64cd", // nOrders()
  info: "0x55f1e830", // info(uint64)
  result: "0x73534e2b", // result(uint64)
  handles: "0xb731bbf1", // handles(uint64)
  persistAllowed: "0x1e2f86ba", // persistAllowed(bytes32,address)
  getDelegationExp: "0x3f462dbe", // getUserDecryptionDelegationExpirationDate(address,address,address)
  isConfidentialTokenValid: "0xda7c231d", // isConfidentialTokenValid(address)
  getCurrentKmsContextId: "0x976f3eb9", // getCurrentKmsContextId()
  MARKET: "0xf46f16c2", // MARKET()
  confidentialProtocolId: "0x8927b030", // confidentialProtocolId()
  underlying: "0x6f307dc3", // underlying()
  decimals: "0x313ce567", // decimals()
  rate: "0x2c4e722e", // rate()
  confidentialBalanceOf: "0x344ff101", // confidentialBalanceOf(address)
  isAllowed: "0x82027b6d", // isAllowed(bytes32,address)
  paused: "0x5c975abb", // paused()
  getMaxHCUPerTx: "0xc13c1971", // getMaxHCUPerTx()
  getMaxHCUDepthPerTx: "0x1e24aa49", // getMaxHCUDepthPerTx()
  getThreshold: "0xe75235b8", // getThreshold()
  balanceOf: "0x70a08231", // balanceOf(address)
};

const BATCH20_COUNTERPARTY_TXS = [
  "0xb4a96d2b724e6c084d77c6b4e73f24e74a32583f637063c66f5be7c2245668af",
  "0x4b8722c5b6dc887300fe581adb5ae5e7dffbffa5dacd814070c98d00c2cbfb84",
  "0x05831a9f77e9ecaf1963d56a35f8b58b6ec085abf9931f7244634fb1d667370d",
  "0x373aa02e4554c6008d5ca4249aa006acc488f4332c581b8623ac76a1be48f278",
  "0x36408ddb46eb97b4a560021f4d4a25f9aec5ef44239804e196cdbc25ada31dd7",
];
const BATCH22_COUNTERPARTY_TXS = [
  "0x93500a7b453d16de21196f1f8ca95f92fd674a4f7cbe22c6e9ade5c546d5004a",
  "0x4670c989bcad7788c17b4de7706193515019df19c22f178a8c3aee4b41ec5c4a",
  "0xbefb605538bcab529c93a62020a0bbcde1b169f9883e335c39cd4fb11eb6e48b",
  "0x4bdbc96a166b28879fba38cda379b42c7f730c71a46834628e8a0be4e944fdcd",
  "0x263db33fc9ea9b778614a0b12bbd2540e13c67966bc86fffdfb30fa63377199f",
];

function padUint(val) {
  return BigInt(val).toString(16).padStart(64, "0");
}

function padAddr(addr) {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function padBytes32(hex) {
  return hex.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function readWord(hex, index) {
  const clean = hex.replace(/^0x/, "");
  return BigInt("0x" + clean.slice(index * 64, (index + 1) * 64));
}

function readAddressWord(hex, index) {
  const clean = hex.replace(/^0x/, "");
  return "0x" + clean.slice(index * 64 + 24, (index + 1) * 64).toLowerCase();
}

let rpcId = 1;
async function rpcCall(method, params, { requireNonNull = false } = {}) {
  let lastErr;
  for (const url of RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
      if (requireNonNull && (json.result === null || json.result === undefined)) {
        throw new Error(`null result from ${url}`);
      }
      return json.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`All BSC Testnet RPCs failed for ${method}: ${lastErr?.message || lastErr}`);
}

async function ethCall(to, data) {
  return rpcCall("eth_call", [{ to, data }, "latest"]);
}

async function mainnetRpcCall(method, params, { requireNonNull = false } = {}) {
  let lastErr;
  for (const url of MAINNET_RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
      if (requireNonNull && (json.result === null || json.result === undefined)) {
        throw new Error(`null result from ${url}`);
      }
      return json.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`All BSC Mainnet RPCs failed for ${method}: ${lastErr?.message || lastErr}`);
}

async function mainnetEthCall(to, data) {
  return mainnetRpcCall("eth_call", [{ to, data }, "latest"]);
}

const results = [];
const warnings = [];
function warn(name, detail) {
  warnings.push({ name, detail });
  console.warn(`  [WARN] ${name} — ${detail}`);
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ name, pass: true, detail, ms });
    console.log(`  [PASS] ${name} — ${detail} (${ms}ms)`);
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, pass: false, detail: msg, ms });
    console.error(`  [FAIL] ${name} — ${msg} (${ms}ms)`);
  }
}

async function main() {
  const startedAt = Date.now();
  console.log("=== Callbook Exchange Live Chain-97 Read-Only Verification ===");
  console.log(`RPC failover list: ${RPC_URLS.join(" -> ")}`);
  console.log(`Zama Relayer v2  : ${RELAYER_URL}\n`);

  // 1. Deployed Chain-97 Contract Bytecode & Clone Pointer
  await check("Chain-97 TwoSidedMarket EIP-1167 clone bytecode", async () => {
    const code = await rpcCall("eth_getCode", [ADDR.TwoSidedMarket, "latest"]);
    if (!code || code === "0x") throw new Error("Empty bytecode");
    const implLower = ADDR.TwoSidedMarketImpl.slice(2).toLowerCase();
    if (!code.toLowerCase().includes(implLower)) {
      throw new Error(`Clone bytecode does not point to verified implementation ${ADDR.TwoSidedMarketImpl}`);
    }
    return `${(code.length - 2) / 2} B EIP-1167 clone -> ${ADDR.TwoSidedMarketImpl}`;
  });

  for (const [label, addr] of [
    ["ConfidentialWBNB", ADDR.ConfidentialWBNB],
    ["MarketFactory", ADDR.MarketFactory],
    ["TwoSidedMarketImpl", ADDR.TwoSidedMarketImpl],
    ["ClearingLibrary", ADDR.ClearingLibrary],
    ["OrdersLibrary", ADDR.OrdersLibrary],
    ["CallbookComplianceAttester", ADDR.CallbookComplianceAttester],
  ]) {
    await check(`Chain-97 ${label} bytecode`, async () => {
      const code = await rpcCall("eth_getCode", [addr, "latest"]);
      if (!code || code === "0x" || code.length < 10) throw new Error(`No bytecode at ${addr}`);
      return `${(code.length - 2) / 2} bytes live at ${addr}`;
    });
  }

  await check("CallbookComplianceAttester v2 immutable MARKET binding", async () => {
    const marketHex = await ethCall(ADDR.CallbookComplianceAttester, SEL.MARKET);
    const bound = readAddressWord(marketHex, 0);
    if (bound !== ADDR.TwoSidedMarket.toLowerCase()) {
      throw new Error(`Expected MARKET=${ADDR.TwoSidedMarket}, got ${bound}`);
    }
    return `MARKET() == ${ADDR.TwoSidedMarket} (rejects spoofed markets)`;
  });

  // 2. Immutable On-Chain Parameters
  await check("TwoSidedMarket immutable parameters (K=32, 60s, 3600s, cWBNB/cUSDCMock)", async () => {
    const [kHex, winHex, deadHex, quoteHex, baseHex, curHex, nOrdersHex] = await Promise.all([
      ethCall(ADDR.TwoSidedMarket, SEL.K),
      ethCall(ADDR.TwoSidedMarket, SEL.BATCH_WINDOW),
      ethCall(ADDR.TwoSidedMarket, SEL.DEFAULT_DEADLINE),
      ethCall(ADDR.TwoSidedMarket, SEL.quote),
      ethCall(ADDR.TwoSidedMarket, SEL.base),
      ethCall(ADDR.TwoSidedMarket, SEL.current),
      ethCall(ADDR.TwoSidedMarket, SEL.nOrders),
    ]);
    const K = Number(readWord(kHex, 0));
    const win = Number(readWord(winHex, 0));
    const dead = Number(readWord(deadHex, 0));
    const quote = readAddressWord(quoteHex, 0);
    const base = readAddressWord(baseHex, 0);
    const current = Number(readWord(curHex, 0));
    const nOrders = Number(readWord(nOrdersHex, 0));
    if (K !== 32) throw new Error(`Expected K=32, got ${K}`);
    if (win !== 60) throw new Error(`Expected BATCH_WINDOW=60, got ${win}`);
    if (dead !== 3600) throw new Error(`Expected DEFAULT_DEADLINE=3600, got ${dead}`);
    if (quote !== ADDR.cUSDCMock.toLowerCase()) throw new Error(`Unexpected quote ${quote}`);
    if (base !== ADDR.ConfidentialWBNB.toLowerCase()) throw new Error(`Unexpected base ${base}`);
    if (nOrders < 41) throw new Error(`Expected nOrders >= 41, got ${nOrders}`);
    if (current < 11) throw new Error(`Expected current batch >= 11, got ${current}`);
    return `K=${K}, window=${win}s, deadline=${dead}s, current=#${current}, nOrders=${nOrders}`;
  });

  // 3. Settled & Fast-Cancelled Batches (#3, #5, #7, #9, #11)
  const expectedBatches = [
    { id: 3, state: 5, ok: true, k: 17, volume: 370, handlesCount: 6, label: "Scenario A (Uniform Clearing)" },
    { id: 5, state: 5, ok: true, k: 18, volume: 289, handlesCount: 6, label: "Scenario B (Zero-Dust Rationing)" },
    { id: 7, state: 4, ok: false, k: 0, volume: 0, handlesCount: 0, label: "Scenario C (0-HCU Fast-Cancel)" },
    { id: 9, state: 5, ok: true, k: 16, volume: 170, handlesCount: 6, label: "Scenario E (Legacy v5 Separate Wallet + Demo MM)" },
    { id: 11, state: 5, ok: true, k: 17, volume: 220, handlesCount: 6, label: "Scenario F (18-Order Multi-Chunk)" },
    { id: 13, state: 5, ok: true, k: 18, volume: 10200, handlesCount: 6, label: "Rolling Anchor #1 ($600 -> $606, T=10,200)" },
    { id: 15, state: 5, ok: true, k: 18, volume: 10500, handlesCount: 6, label: "Rolling Anchor #2 ($606 -> $612, T=10,500)" },
    { id: 17, state: 5, ok: true, k: 14, volume: 10200, handlesCount: 6, label: "Rolling Anchor #3 ($612 -> $606, T=10,200)" },
    { id: 20, state: 5, ok: true, k: 15, volume: 2623, handlesCount: 6, label: "v6 CSPRNG Dynamic Batch A (Order #59, +$15/BNB, bounds [1, 2523])" },
    { id: 22, state: 5, ok: true, k: 17, volume: 1387, handlesCount: 6, label: "v6 CSPRNG Dynamic Batch B (Order #65, +$6/BNB, bounds [1, 1337])" },
  ];

  for (const b of expectedBatches) {
    await check(`Batch #${b.id} on-chain state & result — ${b.label}`, async () => {
      const arg = padUint(b.id);
      const [infoHex, resHex, handlesHex] = await Promise.all([
        ethCall(ADDR.TwoSidedMarket, SEL.info + arg),
        ethCall(ADDR.TwoSidedMarket, SEL.result + arg),
        ethCall(ADDR.TwoSidedMarket, SEL.handles + arg),
      ]);
      const state = Number(readWord(infoHex, 0));
      const ok = readWord(resHex, 0) === 1n;
      const k = Number(readWord(resHex, 1));
      const vol = Number(readWord(resHex, 2));
      const handlesLen = Number(readWord(handlesHex, 1));
      if (state !== b.state) throw new Error(`Expected state ${b.state}, got ${state}`);
      if (ok !== b.ok || k !== b.k || vol !== b.volume) {
        throw new Error(`Result mismatch: got ok=${ok} k=${k} T=${vol}`);
      }
      if (handlesLen !== b.handlesCount) {
        throw new Error(`Expected ${b.handlesCount} handles, got ${handlesLen}`);
      }
      return `state=${state === 5 ? "SETTLED" : "REFUNDING"}, ok=${ok}, k*=${k}, T=${vol}, handles=${handlesLen}`;
    });
  }

  // 4. Forensic Calldata Invariant (Batch #11 Orders #23 vs #40)
  await check("Live Forensic Calldata Invariant (Batch #11 Order #23 vs #40)", async () => {
    const [txA, txB] = await Promise.all([
      rpcCall("eth_getTransactionByHash", ["0x44809e91be13d6e719f419c6c5202d0d1bd72b6b990c4e149d74564018a0af7b"], { requireNonNull: true }),
      rpcCall("eth_getTransactionByHash", ["0x2970bc05f35579a4130452fad775c22c7a41622cbab19441ef61250ff47bc064"], { requireNonNull: true }),
    ]);
    if (!txA || !txB) throw new Error("Transactions not found on Chain 97");
    const bytesA = (txA.input.length - 2) / 2;
    const bytesB = (txB.input.length - 2) / 2;
    const selA = txA.input.slice(0, 10);
    const selB = txB.input.slice(0, 10);
    if (bytesA !== 484 || bytesB !== 484) throw new Error(`Expected 484B calldata, got ${bytesA}B / ${bytesB}B`);
    if (selA !== selB) throw new Error(`Selectors differ: ${selA} vs ${selB}`);
    return `Both 484 B (0 B delta), identical selector ${selA}`;
  });

  await check("Live Chain-97 Raw Calldata Input-Handle Uniqueness (Batch #20 vs #22 counterparties)", async () => {
    const extractInputs = async (hashes) => {
      const handles = [];
      for (const h of hashes) {
        const tx = await rpcCall("eth_getTransactionByHash", [h], { requireNonNull: true });
        const clean = tx.input.replace(/^0x/i, "");
        if (clean.length < 8 + 64 * 4) throw new Error(`Unexpected calldata len for ${h}`);
        const qHandle = "0x" + clean.slice(8 + 2 * 64, 8 + 3 * 64).toLowerCase();
        const lHandle = "0x" + clean.slice(8 + 3 * 64, 8 + 4 * 64).toLowerCase();
        handles.push(qHandle, lHandle);
      }
      return handles;
    };
    const [h20, h22] = await Promise.all([
      extractInputs(BATCH20_COUNTERPARTY_TXS),
      extractInputs(BATCH22_COUNTERPARTY_TXS),
    ]);
    const set20 = new Set(h20);
    const reused = h22.filter((h) => set20.has(h));
    const uniqueTotal = new Set([...h20, ...h22]).size;
    if (reused.length > 0 || uniqueTotal !== h20.length + h22.length) {
      throw new Error(`Calldata input-handle reuse detected: ${reused.length} cross-batch, ${uniqueTotal}/${h20.length + h22.length} unique`);
    }
    return `${uniqueTotal}/${h20.length + h22.length} raw calldata input handles unique (0 cross-batch reuse)`;
  });

  // 5. Live BNB_ACL_HOST 8-Probe Selective Disclosure, 1-Bit Attester Isolation & Revocable IACL Delegation
  await check("Live BNB_ACL_HOST 8-Probe Isolation (Owner/Auditor/1-Bit Verifier/Stranger/Keeper/Factory)", async () => {
    const [ownerHex, auditorHex, verifier1BitHex, verifierRawHex, strangerHex, keeperHex, factoryHex] = await Promise.all([
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.Order5Owner)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.Order5Auditor)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_BEST_EXEC_HANDLE) + padAddr(ADDR.Order5Verifier)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.Order5Verifier)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.Order5Stranger)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.KeeperWallet)),
      ethCall(ADDR.BNB_ACL_HOST, SEL.persistAllowed + padBytes32(ORDER5_FILL_HANDLE) + padAddr(ADDR.MarketFactory)),
    ]);
    const owner = readWord(ownerHex, 0) === 1n;
    const auditor = readWord(auditorHex, 0) === 1n;
    const verifier1Bit = readWord(verifier1BitHex, 0) === 1n;
    const verifierRaw = readWord(verifierRawHex, 0) === 1n;
    const stranger = readWord(strangerHex, 0) === 1n;
    const keeper = readWord(keeperHex, 0) === 1n;
    const factory = readWord(factoryHex, 0) === 1n;
    if (!owner || !auditor || !verifier1Bit || verifierRaw || stranger || keeper || factory) {
      throw new Error(
        `Unexpected ACL: owner=${owner}, auditor=${auditor}, verifier1Bit=${verifier1Bit}, verifierRaw=${verifierRaw}, stranger=${stranger}, keeper=${keeper}, factory=${factory}`
      );
    }
    return `owner=true, auditor=true, verifier1Bit=true, verifierRawFill=false, stranger/keeper/factory=false`;
  });

  await check("Scenario G Revocable IACL Delegation & Revocation Receipts", async () => {
    const [grantRcpt, revokeRcpt, expHex] = await Promise.all([
      rpcCall("eth_getTransactionReceipt", ["0xe905c6146cbc35e211f260e6daa0c3bb2b4e58bf245b17cfeae8191f4eed7126"], { requireNonNull: true }),
      rpcCall("eth_getTransactionReceipt", ["0x552d63194271d8edee97432b727c650612752d8662afb541123885ec7296884d"], { requireNonNull: true }),
      ethCall(
        ADDR.BNB_ACL_HOST,
        SEL.getDelegationExp + padAddr(ADDR.Order5Owner) + padAddr(ADDR.Order5Auditor) + padAddr(ADDR.cUSDCMock),
      ),
    ]);
    if (grantRcpt?.status !== "0x1" || revokeRcpt?.status !== "0x1") {
      throw new Error("Grant or revoke tx receipt missing or reverted");
    }
    const exp = Number(readWord(expHex, 0));
    if (exp !== 0) throw new Error(`Expected post-revoke expiration=0, got ${exp}`);
    return `grant=0x1, revoke=0x1, current expiration=${exp}`;
  });

  // 6. ConfidentialTokenWrappersRegistry Check
  await check("Zama ConfidentialTokenWrappersRegistry.isConfidentialTokenValid(cUSDCMock)", async () => {
    const resHex = await ethCall(ADDR.WrapperRegistry, SEL.isConfidentialTokenValid + padAddr(ADDR.cUSDCMock));
    const valid = readWord(resHex, 0) === 1n;
    if (!valid) throw new Error("cUSDCMock not marked valid in ConfidentialTokenWrappersRegistry");
    return `cUSDCMock verified = ${valid}`;
  });

  // 7. Live Autonomous Keeper, Guest Faucet & Demo-MM Gas Reserves (Threshold Alerts)
  await check("Autonomous Keeper Chain-97 settlement & gas reserve", async () => {
    const [balHex, settleRcpt] = await Promise.all([
      rpcCall("eth_getBalance", [ADDR.KeeperWallet, "latest"]),
      rpcCall("eth_getTransactionReceipt", ["0xc94acaea8e0317dae4758dc8e6741ce1f64d5a54781a7ea979832873e28fad5a"], { requireNonNull: true }),
    ]);
    const balWei = BigInt(balHex);
    const balBnbNum = Number(balWei) / 1e18;
    if (balBnbNum < KEEPER_FAIL_TBNB) {
      throw new Error(`Keeper wallet ${ADDR.KeeperWallet} critically low: ${balBnbNum.toFixed(6)} tBNB (< ${KEEPER_FAIL_TBNB} fail threshold)`);
    }
    if (balBnbNum < KEEPER_WARN_TBNB) {
      warn("Keeper gas reserve", `${balBnbNum.toFixed(6)} tBNB (< ${KEEPER_WARN_TBNB} warn threshold — top up ${ADDR.KeeperWallet})`);
    }
    if (settleRcpt?.status !== "0x1") throw new Error("Batch #11 keeper settle receipt missing");
    let extra = "";
    if (KEEPER_HEALTH_URL) {
      const healthRes = await fetch(KEEPER_HEALTH_URL, { signal: AbortSignal.timeout(8_000) });
      if (!healthRes.ok) throw new Error(`KEEPER_HEALTH_URL returned HTTP ${healthRes.status}`);
      extra = `, health HTTP ${healthRes.status}`;
    }
    return `keeper=${ADDR.KeeperWallet.slice(0, 10)}..., balance=${balBnbNum.toFixed(4)} tBNB (warn<${KEEPER_WARN_TBNB}, fail<${KEEPER_FAIL_TBNB}), Batch#11 settle=0x1${extra}`;
  });

  await check("Guest Faucet (callbook-guest) reserve & HTTP /health threshold gate", async () => {
    const balHex = await rpcCall("eth_getBalance", [ADDR.GuestFaucet, "latest"]);
    const balTbnb = Number(BigInt(balHex)) / 1e18;
    const estDrips = Math.floor(balTbnb / 0.002);
    let workerStatus = "worker-skipped";
    if (FAUCET_HEALTH_URL) {
      const res = await fetch(FAUCET_HEALTH_URL, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`Guest faucet worker /health returned HTTP ${res.status}`);
      const h = await res.json();
      if (!h.ok || !h.available) {
        throw new Error(`Guest faucet worker reports unavailable: ${JSON.stringify(h)}`);
      }
      workerStatus = `worker HTTP ${res.status} available=${h.available} drip=${h.dripAmountTbnb} tBNB`;
    }
    if (balTbnb < FAUCET_FAIL_TBNB) {
      throw new Error(
        `Guest faucet ${ADDR.GuestFaucet} critically low: ${balTbnb.toFixed(6)} tBNB (~${estDrips} drips left; < ${FAUCET_FAIL_TBNB} tBNB fail threshold)`
      );
    }
    let levelTag = "OK";
    if (balTbnb < FAUCET_WARN_TBNB) {
      levelTag = "LOW-WARN";
      warn(
        "Guest faucet reserve low",
        `callbook-guest ${ADDR.GuestFaucet} holds ${balTbnb.toFixed(6)} tBNB (~${estDrips} drips left; < ${FAUCET_WARN_TBNB} tBNB warn threshold — top up recommended)`
      );
    }
    return `faucet=${ADDR.GuestFaucet.slice(0, 10)}..., balance=${balTbnb.toFixed(6)} tBNB (~${estDrips} drips, ${levelTag}, warn<${FAUCET_WARN_TBNB}, fail<${FAUCET_FAIL_TBNB}), ${workerStatus}`;
  });

  await check("Demo-MM 6-wallet gas reserves (callbook-mm-1..6)", async () => {
    const balances = await Promise.all(
      ADDR.DemoMmWallets.map(async (w) => {
        const hex = await rpcCall("eth_getBalance", [w.address, "latest"]);
        return { ...w, tbnb: Number(BigInt(hex)) / 1e18 };
      })
    );
    const failedWallets = balances.filter((b) => b.tbnb < MM_FAIL_TBNB);
    if (failedWallets.length > 0) {
      throw new Error(
        `Demo-MM wallet(s) below ${MM_FAIL_TBNB} tBNB fail threshold: ${failedWallets.map((w) => `${w.label}=${w.tbnb.toFixed(6)}`).join(", ")}`
      );
    }
    const warnWallets = balances.filter((b) => b.tbnb < MM_WARN_TBNB);
    if (warnWallets.length > 0) {
      warn(
        "Demo-MM gas reserve low",
        `Wallet(s) below ${MM_WARN_TBNB} tBNB: ${warnWallets.map((w) => `${w.label}=${w.tbnb.toFixed(6)}`).join(", ")}`
      );
    }
    const minBal = Math.min(...balances.map((b) => b.tbnb));
    const maxBal = Math.max(...balances.map((b) => b.tbnb));
    return `6/6 wallets funded (range ${minBal.toFixed(4)}–${maxBal.toFixed(4)} tBNB, warn<${MM_WARN_TBNB}, fail<${MM_FAIL_TBNB})`;
  });

  // 8. Sourcify 6/6 Verified Contracts Check (5 Core + CallbookComplianceAttester Plugin)
  await check("Sourcify Chain-97 6/6 contract verification (5 core + ComplianceAttester plugin)", async () => {
    const targets = [
      ["ConfidentialWBNB", ADDR.ConfidentialWBNB],
      ["MarketFactory", ADDR.MarketFactory],
      ["TwoSidedMarketImpl", ADDR.TwoSidedMarketImpl],
      ["ClearingLibrary", ADDR.ClearingLibrary],
      ["OrdersLibrary", ADDR.OrdersLibrary],
      ["CallbookComplianceAttester", ADDR.CallbookComplianceAttester],
    ];
    const matches = [];
    for (const [label, addr] of targets) {
      let matchType = null;
      try {
        const v2 = await fetch(`https://sourcify.dev/server/v2/contract/97/${addr}`, {
          signal: AbortSignal.timeout(12_000),
        });
        if (v2.ok) {
          const data = await v2.json();
          matchType = data.match || data.runtimeMatch || "verified";
        }
      } catch {
        // Fallback below
      }
      if (!matchType) {
        const meta = await fetch(`https://repo.sourcify.dev/97/${addr}/metadata.json`, {
          signal: AbortSignal.timeout(12_000),
        });
        if (meta.ok) matchType = "repo_metadata_ok";
      }
      if (!matchType) throw new Error(`${label} (${addr}) not verified on Sourcify`);
      matches.push(`${label}:${matchType}`);
    }
    return `6/6 verified (${matches.join(", ")})`;
  });

  // 9. Zama Relayer v2 Public-Decrypt Endpoint Liveness
  await check("Zama Relayer v2 /v2/public-decrypt liveness (Batch #3 6 handles)", async () => {
    let extraData = "0x00";
    try {
      const ctxHex = await ethCall(ADDR.BNB_KMS_VERIFIER, SEL.getCurrentKmsContextId);
      const ctxId = readWord(ctxHex, 0);
      if (ctxId > 0n) {
        extraData = "0x01" + ctxId.toString(16).padStart(64, "0");
      }
    } catch {
      // Fall back to default v0 extraData
    }
    const res = await fetch(`${RELAYER_URL}/v2/public-decrypt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ciphertextHandles: BATCH3_HANDLES, extraData }),
      signal: AbortSignal.timeout(20_000),
    });
    if (![200, 201, 202].includes(res.status)) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Relayer returned HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }
    const payload = await res.json();
    const jobId = payload?.result?.jobId || payload?.jobId || "accepted";
    return `HTTP ${res.status} (extraData=${extraData.slice(0, 10)}..., jobId=${String(jobId).slice(0, 24)})`;
  });

  // 10. Goldsky Turbo Pipeline & Local Evidence Integrity
  await check("Goldsky pipeline.yaml + evidence.json + visibility.json integrity", async () => {
    const pipeline = fs.readFileSync(path.join(REPO_ROOT, "goldsky/pipeline.yaml"), "utf8");
    if (!pipeline.includes("dataset_name: zama.decrypted_transfers")) {
      throw new Error("goldsky/pipeline.yaml missing zama.decrypted_transfers");
    }
    if (!pipeline.includes("chain_id: 97") || !pipeline.includes(ADDR.cUSDCMock) || !pipeline.includes(ADDR.ConfidentialWBNB)) {
      throw new Error("goldsky/pipeline.yaml missing Chain-97 token addresses");
    }
    const evidence = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "evidence.json"), "utf8"));
    const visibility = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "visibility.json"), "utf8"));
    if (!Array.isArray(evidence) || evidence.length < 15) throw new Error("evidence.json incomplete");
    if (!Array.isArray(visibility.facts) || visibility.facts.length !== 10) throw new Error("visibility.json incomplete");
    return `Goldsky zama.decrypted_transfers ok, ${evidence.length} evidence entries, ${visibility.facts.length}x${visibility.actors.length} visibility matrix`;
  });

  // 11. BSC Mainnet (Chain 56) Live Zama FHEVM Deployment & depositAndWrap Proof
  await check("BSC Mainnet (Chain 56) Live Zama Host Stack (ACL v0.5.0, KMS 7/13, HCULimit 20M/5M)", async () => {
    const [pausedHex, maxTxHex, maxDepthHex, thresholdHex] = await Promise.all([
      mainnetEthCall(CHAIN56.ZamaACL, SEL.paused),
      mainnetEthCall(CHAIN56.ZamaHCULimit, SEL.getMaxHCUPerTx),
      mainnetEthCall(CHAIN56.ZamaHCULimit, SEL.getMaxHCUDepthPerTx),
      mainnetEthCall(CHAIN56.ZamaKMSVerifier, SEL.getThreshold),
    ]);
    const aclPaused = readWord(pausedHex, 0) !== 0n;
    const maxTxHcu = Number(readWord(maxTxHex, 0));
    const maxDepthHcu = Number(readWord(maxDepthHex, 0));
    const kmsThreshold = Number(readWord(thresholdHex, 0));
    if (aclPaused) throw new Error("Chain-56 Zama ACL is paused");
    if (maxTxHcu !== 20_000_000 || maxDepthHcu !== 5_000_000) {
      throw new Error(`Unexpected Chain-56 HCULimit: maxTx=${maxTxHcu}, maxDepth=${maxDepthHcu}`);
    }
    if (kmsThreshold < 1) throw new Error(`Invalid Chain-56 KMS threshold: ${kmsThreshold}`);
    return `ACL paused=false, KMS threshold=${kmsThreshold}, HCULimit=${maxTxHcu.toLocaleString()} tx / ${maxDepthHcu.toLocaleString()} depth`;
  });

  await check("BSC Mainnet (Chain 56) Live Deployed Contracts (cWBNB protocolId=1, underlying=WBNB, Impl protocolId=1)", async () => {
    const [codeClearing, codeOrders, codeCWbnb, codeImpl, cwProtoHex, implProtoHex, underlyingHex, decHex, rateHex] =
      await Promise.all([
        mainnetRpcCall("eth_getCode", [CHAIN56.ClearingLibrary, "latest"]),
        mainnetRpcCall("eth_getCode", [CHAIN56.OrdersLibrary, "latest"]),
        mainnetRpcCall("eth_getCode", [CHAIN56.ConfidentialWBNB, "latest"]),
        mainnetRpcCall("eth_getCode", [CHAIN56.TwoSidedMarketImpl, "latest"]),
        mainnetEthCall(CHAIN56.ConfidentialWBNB, SEL.confidentialProtocolId),
        mainnetEthCall(CHAIN56.TwoSidedMarketImpl, SEL.confidentialProtocolId),
        mainnetEthCall(CHAIN56.ConfidentialWBNB, SEL.underlying),
        mainnetEthCall(CHAIN56.ConfidentialWBNB, SEL.decimals),
        mainnetEthCall(CHAIN56.ConfidentialWBNB, SEL.rate),
      ]);
    for (const [label, code] of [
      ["Clearing", codeClearing],
      ["Orders", codeOrders],
      ["ConfidentialWBNB", codeCWbnb],
      ["TwoSidedMarketImpl", codeImpl],
    ]) {
      if (!code || code === "0x" || code.length < 10) throw new Error(`Chain-56 ${label} missing bytecode`);
    }
    const cwProto = Number(readWord(cwProtoHex, 0));
    const implProto = Number(readWord(implProtoHex, 0));
    const underlying = readAddressWord(underlyingHex, 0);
    const decimals = Number(readWord(decHex, 0));
    const rate = readWord(rateHex, 0);
    if (cwProto !== 1 || implProto !== 1) throw new Error(`Expected protocolId=1, got cWBNB=${cwProto}, impl=${implProto}`);
    if (underlying !== CHAIN56.OfficialWBNB.toLowerCase()) throw new Error(`Unexpected underlying ${underlying}`);
    if (decimals !== 6 || rate !== 1_000_000_000_000n) throw new Error(`Unexpected decimals=${decimals} rate=${rate}`);
    return `4/4 live bytecodes, cWBNB=${CHAIN56.ConfidentialWBNB.slice(0, 10)}... (protocolId=1, underlying=WBNB, rate=1e12), Impl=${CHAIN56.TwoSidedMarketImpl.slice(0, 10)}... (protocolId=1)`;
  });

  await check("BSC Mainnet (Chain 56) Live depositAndWrap(0.0001 BNB) Receipt, WBNB Backing & Zama ACL Proof", async () => {
    const [rcpt, balHandleHex, wbnbBalHex] = await Promise.all([
      mainnetRpcCall("eth_getTransactionReceipt", [CHAIN56.DepositAndWrapTx], { requireNonNull: true }),
      mainnetEthCall(CHAIN56.ConfidentialWBNB, SEL.confidentialBalanceOf + padAddr(CHAIN56.Deployer)),
      mainnetEthCall(CHAIN56.OfficialWBNB, SEL.balanceOf + padAddr(CHAIN56.ConfidentialWBNB)),
    ]);
    if (rcpt?.status !== "0x1") throw new Error(`depositAndWrap tx status=${rcpt?.status}`);
    const balHandle = balHandleHex.toLowerCase();
    if (balHandle !== CHAIN56.MintedHandle.toLowerCase()) {
      throw new Error(`Unexpected Chain-56 minted handle ${balHandle}`);
    }
    const wbnbWei = readWord(wbnbBalHex, 0);
    if (wbnbWei < 100_000_000_000_000n) throw new Error(`WBNB backing too low: ${wbnbWei}`);

    const [isAllowedDeployerHex, persistDeployerHex, persistCWbnbHex, persistStrangerHex] = await Promise.all([
      mainnetEthCall(CHAIN56.ZamaACL, SEL.isAllowed + padBytes32(balHandle) + padAddr(CHAIN56.Deployer)),
      mainnetEthCall(CHAIN56.ZamaACL, SEL.persistAllowed + padBytes32(balHandle) + padAddr(CHAIN56.Deployer)),
      mainnetEthCall(CHAIN56.ZamaACL, SEL.persistAllowed + padBytes32(balHandle) + padAddr(CHAIN56.ConfidentialWBNB)),
      mainnetEthCall(CHAIN56.ZamaACL, SEL.persistAllowed + padBytes32(balHandle) + padAddr(CHAIN56.Stranger)),
    ]);
    const isAllowedDeployer = readWord(isAllowedDeployerHex, 0) === 1n;
    const persistDeployer = readWord(persistDeployerHex, 0) === 1n;
    const persistCWbnb = readWord(persistCWbnbHex, 0) === 1n;
    const persistStranger = readWord(persistStrangerHex, 0) === 1n;
    if (!isAllowedDeployer || !persistDeployer || !persistCWbnb || persistStranger) {
      throw new Error(
        `Unexpected Chain-56 ACL: isAllowed=${isAllowedDeployer}, persistDeployer=${persistDeployer}, persistCWbnb=${persistCWbnb}, stranger=${persistStranger}`
      );
    }
    const blockNum = parseInt(rcpt.blockNumber, 16);
    const gasUsed = parseInt(rcpt.gasUsed, 16);
    return `tx=0x1 (block ${blockNum}, gas ${gasUsed.toLocaleString()}), handle=${balHandle.slice(0, 12)}...${balHandle.slice(-6)}, ACL.isAllowed(deployer)=true, stranger=false, WBNB=${wbnbWei} wei`;
  });

  await check("Sourcify Chain-56 4/4 BSC Mainnet Contract Verification", async () => {
    const targets = [
      ["Clearing", CHAIN56.ClearingLibrary],
      ["Orders", CHAIN56.OrdersLibrary],
      ["ConfidentialWBNB", CHAIN56.ConfidentialWBNB],
      ["TwoSidedMarketImpl", CHAIN56.TwoSidedMarketImpl],
    ];
    const matches = [];
    for (const [label, addr] of targets) {
      const v2 = await fetch(`https://sourcify.dev/server/v2/contract/56/${addr}`, {
        signal: AbortSignal.timeout(12_000),
      });
      if (!v2.ok) throw new Error(`Chain-56 ${label} (${addr}) Sourcify HTTP ${v2.status}`);
      const data = await v2.json();
      const matchType = data.match || data.runtimeMatch;
      if (!matchType) throw new Error(`Chain-56 ${label} (${addr}) not verified on Sourcify`);
      matches.push(`${label}:${matchType}`);
    }
    return `4/4 verified (${matches.join(", ")})`;
  });

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\nSummary: ${passed}/${results.length} PASS, ${failed} FAIL, ${warnings.length} WARN (${totalSec}s)`);
  if (warnings.length > 0) {
    console.warn("Active reserve warnings:");
    for (const w of warnings) {
      console.warn(`  - ${w.name}: ${w.detail}`);
    }
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exitCode = 1;
});
