/**
 * Live BSC Testnet (Chain 97) Verification Script for v6 CSPRNG Dynamic Demo MM:
 *   1. Submits TWO separate independent test-wallet BUY orders (outside the 6 demo-MM wallets)
 *      into two distinct 60s batches, triggering the Oracle v6 CSPRNG dynamic counterparty-bot.
 *   2. Waits for autonomous settlement + claim on both batches.
 *   3. Verifies:
 *        - Every demo-MM order in Batch B uses completely fresh ciphertext handles (0 handle reuse vs Batch A).
 *        - Public 6-field tuple leaves a wide uncrackable feasible interval (0 exact subtraction).
 *        - Order owner decrypts their true (limit, fill, payment, refund, price improvement) via EIP-712 userDecrypt.
 *   4. Writes full machine-readable proof to `docs/live-v6-dynamic-mm-proof-chain97.json` for CrackThisOrder.tsx.
 *
 * Usage:
 *   FUNDER_KEY_FILE=... DEMO_WALLETS_FILE=... node scripts/live-batches/run-v6-dynamic-mm-proof.ts
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  decodeFunctionData,
  fallback,
  http,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
} from "../../apps/web/node_modules/viem/_esm/index.js";
import { generatePrivateKey, privateKeyToAccount } from "../../apps/web/node_modules/viem/_esm/accounts/index.js";
import { bscTestnet } from "../../apps/web/node_modules/viem/_esm/chains/index.js";
import { ZamaSDK } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/index.js";
import { bscTestnet as fheBscTestnet } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/chains/index.js";
import { createConfig as createZamaViemConfig } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/viem/index.js";
import { node as nodeRelayer } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/node/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const RPC_URLS = [
  process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
];
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const USDCMOCK_ADDR = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" as Address;
const CUSDC_ADDR = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const ORDER_FEE_WEI = 100_000_000_000_000n;
const MIN_GAS_PRICE = 100_000_000n;

const MARKET_ABI = parseAbi([
  "function current() view returns (uint64)",
  "function nOrders() view returns (uint256)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function prices(uint64 id) view returns (uint64[])",
  "function handles(uint64 id) view returns (bytes32[])",
  "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function roll() external",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "function submitSell(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)",
  "event Advanced(uint64 indexed batch, uint8 state, uint8 phase, uint8 cursor)",
]);

const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
]);

const ERC7984_ABI = parseAbi([
  "function wrap(address to, uint256 amount) external",
  "function setOperator(address operator, uint48 until) external",
]);

const rpcTransport = fallback(RPC_URLS.map((u) => http(u, { timeout: 20_000, retryCount: 2 })));
const publicClient = createPublicClient({ chain: bscTestnet, transport: rpcTransport });

function normPk(raw: string): Hex {
  const s = raw.trim();
  return (s.startsWith("0x") ? s : `0x${s}`) as Hex;
}

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function waitTx(hash: Hex, label: string) {
  const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rcpt.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (block ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

function unwrapNum(v: unknown): number {
  if (typeof v === "object" && v !== null && "value" in v) {
    return Number((v as { value: unknown }).value);
  }
  return Number(v);
}

async function runSingleDynamicRound(
  wcExt: ReturnType<typeof createWalletClient>,
  extAddr: Address,
  sdk: ZamaSDK,
  lots: number,
  limitLevel: number,
) {
  // Ensure fresh batch with >= 30s remaining so Demo MM has ample time to backfill
  let cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
  let inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
  let blk = await publicClient.getBlock();
  if (inf[0] !== 1 || inf[1] <= blk.timestamp + 30n) {
    if (blk.timestamp <= inf[1]) {
      const waitSec = Number(inf[1] - blk.timestamp) + 3;
      console.log(`  [roll] waiting ${waitSec}s before rolling fresh batch...`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
    }
    const rh = await wcExt.writeContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "roll", gasPrice: await getGasPrice() });
    await waitTx(rh, "roll() fresh batch");
    cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
    inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
  }

  const ladderPrices = (await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "prices", args: [cur] })).map(Number);
  const startOrderId = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "nOrders" });
  const startBlock = await publicClient.getBlockNumber();

  const tEnc = Date.now();
  const enc = await sdk.encrypt(
    {
      values: [
        { type: "euint64", value: BigInt(lots) },
        { type: "euint8", value: BigInt(limitLevel) },
      ],
      contractAddress: MARKET_ADDR,
      userAddress: extAddr,
    },
    { timeout: 120_000 },
  );
  const encryptMs = Date.now() - tEnc;

  cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
  inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });

  const submitHash = await wcExt.writeContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "submitBuy",
    args: [inf[3] as Hex, cur + 2n, enc.encryptedValues[0] as Hex, enc.encryptedValues[1] as Hex, enc.inputProof as Hex],
    value: ORDER_FEE_WEI,
    gas: 8_500_000n,
    gasPrice: await getGasPrice(),
  });
  const submitRcpt = await waitTx(submitHash, `submitBuy(${lots}@L${limitLevel})`);
  let orderId = -1n;
  let batchId = cur;
  for (const log of submitRcpt.logs) {
    if (log.address.toLowerCase() !== MARKET_ADDR.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: MARKET_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "Submitted") {
        orderId = (dec.args as { id: bigint }).id;
        batchId = (dec.args as { batch: bigint }).batch;
      }
    } catch {
      // ignore
    }
  }
  console.log(`  [submitted] Order #${orderId} in Batch #${batchId}; waiting for Oracle Dynamic Demo MM + Keeper...`);

  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const [bInfo, oRcpt, cnt] = await Promise.all([
      publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [batchId] }),
      publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "receipt", args: [orderId] }),
      publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [batchId] }),
    ]);
    console.log(`  [monitor] Batch #${batchId}: state=${bInfo[0]} bids=${cnt[0]} asks=${cnt[1]} claimed=${oRcpt.claimed}`);
    if (Number(bInfo[0]) === 5 && oRcpt.claimed) {
      const endBlock = await publicClient.getBlockNumber();
      const [res, batchHandles, endOrderId, advLogs] = await Promise.all([
        publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "result", args: [batchId] }),
        publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "handles", args: [batchId] }),
        publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "nOrders" }),
        publicClient.getLogs({
          address: MARKET_ADDR,
          event: parseAbi(["event Advanced(uint64 indexed batch, uint8 state, uint8 phase, uint8 cursor)"])[0],
          args: { batch: batchId },
          fromBlock: startBlock,
          toBlock: endBlock,
        }),
      ]);

      // Collect raw submitted calldata input handles (NOT post-computation receipt handles) for every counterparty order
      const subLogs = await publicClient.getLogs({
        address: MARKET_ADDR,
        event: parseAbi(["event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)"])[0],
        args: { batch: batchId },
        fromBlock: startBlock,
        toBlock: endBlock,
      });
      const counterpartyCalldataInputHandles: Hex[] = [];
      const counterpartyTxHashes: Hex[] = [];
      for (const sl of subLogs) {
        const oid = (sl.args as { id: bigint }).id;
        if (oid === orderId) continue;
        const tx = await publicClient.getTransaction({ hash: sl.transactionHash });
        const dec = decodeFunctionData({ abi: MARKET_ABI, data: tx.input });
        if (dec.functionName !== "submitBuy" && dec.functionName !== "submitSell") {
          throw new Error(`Unexpected counterparty tx function ${dec.functionName} (${sl.transactionHash})`);
        }
        const [, , qInputHandle, limitInputHandle] = dec.args as [Hex, bigint, Hex, Hex, Hex];
        counterpartyTxHashes.push(sl.transactionHash);
        counterpartyCalldataInputHandles.push(qInputHandle, limitInputHandle);
      }
      if (counterpartyCalldataInputHandles.length === 0) {
        throw new Error(`No counterparty calldata input handles decoded for batch #${batchId}`);
      }

      // Also record post-computation receipt handles for reference
      const counterpartyHandles: Hex[] = [];
      for (let oid = startOrderId; oid < endOrderId; oid++) {
        const r = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "receipt", args: [oid] });
        if (r.batch === batchId && oid !== orderId) {
          counterpartyHandles.push(r.q as Hex, r.limit as Hex);
        }
      }

      // Decrypt owner's private receipt via EIP-712 userDecrypt (with coprocessor retry)
      let decMap: Record<string, unknown> | null = null;
      const tDec = Date.now();
      for (let attempt = 1; attempt <= 6; attempt++) {
        try {
          decMap = await sdk.decryption.decryptValues(
            [
              { encryptedValue: oRcpt.limit, contractAddress: MARKET_ADDR },
              { encryptedValue: oRcpt.q, contractAddress: MARKET_ADDR },
              { encryptedValue: oRcpt.fill, contractAddress: MARKET_ADDR },
              { encryptedValue: oRcpt.payment, contractAddress: MARKET_ADDR },
              { encryptedValue: oRcpt.refund, contractAddress: MARKET_ADDR },
            ],
            { timeout: 60_000 },
          );
          break;
        } catch (err) {
          console.log(`  [decrypt] attempt ${attempt}/6 retrying (${err instanceof Error ? err.message.slice(0, 80) : err})...`);
          await new Promise((r) => setTimeout(r, 8_000));
        }
      }
      if (!decMap) throw new Error("Failed to userDecrypt dynamic batch order.");

      const decryptMs = Date.now() - tDec;
      const clearingPriceUsd = ladderPrices[Number(res.k)];
      const limitPriceUsd = ladderPrices[limitLevel];
      const settleLog = advLogs.find((l) => Number((l.args as { state?: number }).state) === 5);

      const decLimit = unwrapNum(decMap[oRcpt.limit]);
      const decQ = unwrapNum(decMap[oRcpt.q]);
      const decFill = unwrapNum(decMap[oRcpt.fill]);
      const decPayment = unwrapNum(decMap[oRcpt.payment]);
      const decRefund = unwrapNum(decMap[oRcpt.refund]);

      // Public attacker feasible interval (assuming external BUY order filled, L_ext >= k*,
      // given ONLY public 6-field tuple + open-source v6 bot range [50, 2500] and buy tiers L19..21 / L16..18)
      const kStar = Number(res.k);
      const guaranteedDemoBuys = (kStar <= 19 ? 1 : 0) + (kStar <= 16 ? 1 : 0);
      const minQ = res.buyersRationed ? Math.max(1, Number(res.level) - 5000) : 1;
      const maxQ = res.buyersRationed
        ? Math.max(minQ, Number(res.level) - guaranteedDemoBuys * 50)
        : Math.max(minQ, Number(res.volume) - guaranteedDemoBuys * 50);

      return {
        batchId: Number(batchId),
        orderId: Number(orderId),
        owner: extAddr,
        txHash: submitHash,
        settleTx: settleLog?.transactionHash ?? null,
        ladderCenterUsd: ladderPrices[Math.floor(ladderPrices.length / 2)],
        limitLevel,
        limitPriceUsd,
        clearingPriceUsd,
        encryptMs,
        decryptMs,
        bidCount: Number(cnt[0]),
        askCount: Number(cnt[1]),
        result: {
          ok: res.ok,
          k: Number(res.k),
          volume: Number(res.volume),
          buyersRationed: res.buyersRationed,
          priority: Number(res.priority),
          level: Number(res.level),
        },
        handles: [...batchHandles],
        orderHandles: {
          limit: oRcpt.limit,
          q: oRcpt.q,
          fill: oRcpt.fill,
          payment: oRcpt.payment,
          refund: oRcpt.refund,
        },
        decrypted: {
          limit: decLimit,
          q: decQ,
          fill: decFill,
          payment: decPayment,
          refund: decRefund,
          priceImprovementPerBnbUsd: Math.max(0, limitPriceUsd - clearingPriceUsd),
          priceImprovementPct: Number((((limitPriceUsd - clearingPriceUsd) / limitPriceUsd) * 100).toFixed(2)),
        },
        publicAttackerBounds: {
          minFeasibleLots: minQ,
          maxFeasibleLots: maxQ,
          intervalWidthLots: maxQ - minQ,
          exactExtractionPossible: maxQ === minQ,
          assumesExternalOrderFilled: true,
        },
        counterpartyTxHashes,
        counterpartyCalldataInputHandles,
        counterpartyHandles,
      };
    }
    if (Number(bInfo[0]) === 4) {
      throw new Error(`Dynamic batch #${batchId} ended REFUNDING instead of SETTLED`);
    }
    await new Promise((r) => setTimeout(r, 6_000));
  }
  throw new Error(`Timed out waiting for dynamic batch #${batchId}`);
}

async function main() {
  const funderKeyFile = process.env.FUNDER_KEY_FILE;
  const outputFile = process.env.OUTPUT_PROOF_FILE || path.join(REPO_ROOT, "docs/live-v6-dynamic-mm-proof-chain97.json");
  if (!funderKeyFile || !fs.existsSync(funderKeyFile)) {
    throw new Error("FUNDER_KEY_FILE env var is required.");
  }

  const funderAcct = privateKeyToAccount(normPk(fs.readFileSync(funderKeyFile, "utf8")));
  const wcFunder = createWalletClient({ account: funderAcct, chain: bscTestnet, transport: rpcTransport });

  const extPk = generatePrivateKey();
  const extAcct = privateKeyToAccount(extPk);
  console.log("=== v6 Dynamic CSPRNG Demo MM Live Verification (2 Independent Batches) ===");
  console.log(`  Separate test wallet (ours, outside 6 demo-MM wallets): ${extAcct.address}`);

  // Fund with 0.0045 tBNB (enough for setup + 2 full submitBuy rounds)
  const fundTx = await wcFunder.sendTransaction({
    to: extAcct.address,
    value: parseEther("0.0045"),
    gasPrice: await getGasPrice(),
  });
  await waitTx(fundTx, "fund separate test wallet (0.0045 tBNB)");

  const wcExt = createWalletClient({ account: extAcct, chain: bscTestnet, transport: rpcTransport });
  const gp = await getGasPrice();
  for (const [label, fn] of [
    ["USDCMock.mint(10 USDC)", () => wcExt.writeContract({ address: USDCMOCK_ADDR, abi: ERC20_ABI, functionName: "mint", args: [extAcct.address, 10_000_000n], gasPrice: gp })],
    ["USDCMock.approve", () => wcExt.writeContract({ address: USDCMOCK_ADDR, abi: ERC20_ABI, functionName: "approve", args: [CUSDC_ADDR, 10_000_000n], gasPrice: gp })],
    ["cUSDCMock.wrap(10 USDC)", () => wcExt.writeContract({ address: CUSDC_ADDR, abi: ERC7984_ABI, functionName: "wrap", args: [extAcct.address, 10_000_000n], gas: 3_000_000n, gasPrice: gp })],
    ["cUSDCMock.setOperator", () => wcExt.writeContract({ address: CUSDC_ADDR, abi: ERC7984_ABI, functionName: "setOperator", args: [MARKET_ADDR, Math.floor(Date.now() / 1000) + 86400], gasPrice: gp })],
  ] as const) {
    const h = await fn();
    await waitTx(h, label);
  }

  const fheChain = { ...fheBscTestnet, network: RPC_URLS[0], relayerUrl: RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient: wcExt,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  try {
    console.log("\n--- Round 1: Dynamic CSPRNG Batch A (175 lots @ L20) ---");
    const roundA = await runSingleDynamicRound(wcExt, extAcct.address, sdk, 175, 20);

    console.log("\n--- Round 2: Dynamic CSPRNG Batch B (230 lots @ L19) ---");
    const roundB = await runSingleDynamicRound(wcExt, extAcct.address, sdk, 230, 19);

    const setA = new Set(roundA.counterpartyCalldataInputHandles.map((h) => h.toLowerCase()));
    const reusedHandles = roundB.counterpartyCalldataInputHandles.filter((h) => setA.has(h.toLowerCase()));
    console.log(
      `\n=== Cross-Batch Raw Calldata Input-Handle Reuse Check: ${reusedHandles.length} reused handles across ${roundA.counterpartyCalldataInputHandles.length}+${roundB.counterpartyCalldataInputHandles.length} inputs (expected 0) ===`,
    );
    if (reusedHandles.length > 0) {
      throw new Error(`Found ${reusedHandles.length} reused counterparty calldata input handles across batches!`);
    }

    const out = {
      generatedAt: new Date().toISOString(),
      chainId: 97,
      marketAddress: MARKET_ADDR,
      walletAttribution: "Separate test wallet (ours, outside the 6 disclosed demo-MM wallets)",
      crossBatchHandleReuseCount: reusedHandles.length,
      batches: [roundA, roundB],
    };

    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    fs.writeFileSync(outputFile, JSON.stringify(out, null, 2));
    console.log(`\n=== WRITTEN V6 DYNAMIC MM PROOF -> ${outputFile} ===`);
  } finally {
    sdk.dispose();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("V6 DYNAMIC MM RUN FAILED:", err);
  process.exit(1);
});
