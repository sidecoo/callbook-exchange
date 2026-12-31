/**
 * Event-triggered instant-counterparty demo market maker for Callbook Exchange (BSC Testnet, Chain 97).
 *
 * v6 Security Upgrade (fixes v5 static-size subtraction leakage):
 *   - Generates fresh CSPRNG quantities (`crypto.randomInt`) and randomized tick placement
 *     for EVERY batch — zero static hardcoded sizes, zero plaintext quantities in logs or repo.
 *   - Re-encrypts all 6 quotes fresh via Zama FHE for every batch and pops them from an
 *     in-memory background-replenished queue (2 batches deep) — ciphertext handles are NEVER
 *     reused across batches.
 *   - Covers both priority and marginal tiers on buy & sell sides so external orders cross
 *     cleanly while preventing single-order subtraction from public (A_p, A_lvl, T) totals.
 *   - Caps single-side total volume below minAnchorVolume (10,000 lots) so demo-MM backfills
 *     do not unintentionally drift the rolling ladder center.
 *   - Multi-RPC failover + persistent daily batch cap (default 200/day) + svc-state-v1 health.
 */

import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  fallback,
  formatEther,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";

const PRIMARY_RPC = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const RPC_URLS = [
  PRIMARY_RPC,
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB_ADDR = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const CUSDC_ADDR = (process.env.CUSDC_ADDRESS || "0xbD875FBC6048461f703691793049Da082CeF9e78") as Address;
const DEMO_WALLETS_FILE = process.env.DEMO_WALLETS_FILE;
const STATE_FILE = process.env.MM_STATE_FILE?.trim();
const COUNTER_FILE =
  process.env.MM_COUNTER_FILE?.trim() ||
  process.env.MM_CACHE_FILE?.trim() ||
  (STATE_FILE ? path.join(path.dirname(STATE_FILE), "demo-mm-counters.json") : "");
const POLL_MS = Number(process.env.POLL_INTERVAL_MS || "4000");
const MAX_DAILY_BATCHES = Number(process.env.MAX_DAILY_BATCHES || "200");
const MIN_LOT_SIZE = Math.max(50, Number(process.env.MIN_LOT_SIZE || "50"));
const MAX_LOT_SIZE = Math.max(MIN_LOT_SIZE + 50, Number(process.env.MAX_LOT_SIZE || "2500"));
const MAX_SIDE_TOTAL_LOTS = Math.min(9_000, Number(process.env.MAX_SIDE_TOTAL_LOTS || "8000"));
const MAX_ORDERS_PER_SIDE = 1024;
const MIN_COVER_PER_SIDE = Math.min(3, Math.max(2, Number(process.env.MIN_COVER_PER_SIDE || "2")));
const QUEUE_TARGET_DEPTH = Math.max(1, Number(process.env.QUOTE_QUEUE_DEPTH || "2"));
const MIN_BUYER_TBNB = Number(process.env.MIN_BUYER_TBNB || "0.0015");
const MIN_SELLER_TBNB = Number(process.env.MIN_SELLER_TBNB || "0.0012");
const ORDER_FEE_WEI = 100_000_000_000_000n;
const MIN_GAS_PRICE = 100_000_000n;

const MARKET_ABI = parseAbi([
  "function current() view returns (uint64)",
  "function nOrders() view returns (uint256)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "function submitSell(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
]);

const ERC7984_ABI = parseAbi([
  "function isOperator(address holder, address spender) view returns (bool)",
]);

interface WalletEntry {
  label: string;
  privateKey: Hex;
  address: Address;
}

interface DemoWalletSet {
  buyers: WalletEntry[];
  sellers: WalletEntry[];
}

interface EncryptedQuote {
  wallet: WalletEntry;
  side: "buy" | "sell";
  tierOrder: number;
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
}

interface EncryptedBatchPoolSlot {
  poolId: number;
  createdAt: number;
  buys: EncryptedQuote[];
  sells: EncryptedQuote[];
}

interface PersistedCounters {
  marketAddress: Address;
  dayKey: string;
  dailyFilledBatches: number;
  totalFilledBatches: number;
  uniquePoolsGenerated: number;
}

const rpcTransport = fallback(
  RPC_URLS.map((url) => http(url, { timeout: 15_000, retryCount: 1 })),
);

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: rpcTransport,
});

function pickRandom<T>(items: readonly T[]): T {
  return items[randomInt(0, items.length)];
}

function shuffleCrypto<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Computes how many CSPRNG demo cover orders to send on each side for an external-triggered batch.
 *
 * Anti-Sybil hardening:
 *   - Always injects at least `minCoverPerSide` (default 2) fresh CSPRNG demo orders on BOTH sides
 *     regardless of how many external orders are already present, preventing a 3-order Sybil from
 *     suppressing all demo cover quotes down to 0.
 *   - Still satisfies the 3-order per-side quorum when the opposite side has 0 external orders.
 *   - Strictly respects the TwoSidedMarket `MAX_ORDERS = 1024` per-side cap.
 */
export function computeDemoCoverTargets(params: {
  currentBids: number;
  currentAsks: number;
  alreadySentBuys: number;
  alreadySentSells: number;
  minCoverPerSide?: number;
  maxOrdersPerSide?: number;
}): { neededBuys: number; neededSells: number } {
  const minCover = Math.min(3, Math.max(1, params.minCoverPerSide ?? MIN_COVER_PER_SIDE));
  const maxOrders = params.maxOrdersPerSide ?? MAX_ORDERS_PER_SIDE;

  const externalBids = Math.max(0, params.currentBids - params.alreadySentBuys);
  const externalAsks = Math.max(0, params.currentAsks - params.alreadySentSells);

  const targetDemoBuys = Math.min(3, Math.max(minCover, 3 - externalBids));
  const targetDemoSells = Math.min(3, Math.max(minCover, 3 - externalAsks));

  const remainingBuyCap = Math.max(0, maxOrders - params.currentBids);
  const remainingSellCap = Math.max(0, maxOrders - params.currentAsks);

  return {
    neededBuys: Math.min(remainingBuyCap, Math.max(0, targetDemoBuys - params.alreadySentBuys)),
    neededSells: Math.min(remainingSellCap, Math.max(0, targetDemoSells - params.alreadySentSells)),
  };
}

/**
 * Draws 3 CSPRNG lot sizes in [MIN_LOT_SIZE, MAX_LOT_SIZE] whose sum is capped at MAX_SIDE_TOTAL_LOTS
 * so demo backfills preserve privacy entropy without crossing the 10,000-lot minAnchorVolume gate.
 */
function drawBoundedSideLots(): [number, number, number] {
  const raw = [
    randomInt(MIN_LOT_SIZE, MAX_LOT_SIZE + 1),
    randomInt(MIN_LOT_SIZE, MAX_LOT_SIZE + 1),
    randomInt(MIN_LOT_SIZE, MAX_LOT_SIZE + 1),
  ];
  const sum = raw[0] + raw[1] + raw[2];
  if (sum <= MAX_SIDE_TOTAL_LOTS) {
    return [raw[0], raw[1], raw[2]];
  }
  const scale = MAX_SIDE_TOTAL_LOTS / sum;
  const scaled = raw.map((v) => Math.max(MIN_LOT_SIZE, Math.floor(v * scale)));
  return [scaled[0], scaled[1], scaled[2]];
}

function writeHealth(ok: boolean, detail: Record<string, unknown>) {
  if (!STATE_FILE) return;
  try {
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          schema: "svc-state-v1",
          service: "callbook-demo-mm",
          state: ok ? "ok" : "degraded",
          updated_at: new Date().toISOString(),
          chain_id: 97,
          market: MARKET_ADDR,
          mode: "csprng-dynamic-per-batch-v6",
          rss_mb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
          ...detail,
        },
        null,
        2,
      ),
    );
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Best-effort heartbeat
  }
}

function saveCounters(state: PersistedCounters) {
  if (!COUNTER_FILE) return;
  try {
    const tmp = `${COUNTER_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, COUNTER_FILE);
  } catch {
    // Best-effort persistence (counters only; never persists plaintext or reusable ciphertexts)
  }
}

function loadCounters(): PersistedCounters {
  const today = new Date().toISOString().slice(0, 10);
  if (!COUNTER_FILE || !fs.existsSync(COUNTER_FILE)) {
    return {
      marketAddress: MARKET_ADDR,
      dayKey: today,
      dailyFilledBatches: 0,
      totalFilledBatches: 0,
      uniquePoolsGenerated: 0,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(COUNTER_FILE, "utf8")) as Partial<PersistedCounters>;
    if ((parsed.marketAddress || "").toLowerCase() !== MARKET_ADDR.toLowerCase()) {
      return {
        marketAddress: MARKET_ADDR,
        dayKey: today,
        dailyFilledBatches: 0,
        totalFilledBatches: 0,
        uniquePoolsGenerated: 0,
      };
    }
    const sameDay = parsed.dayKey === today;
    return {
      marketAddress: MARKET_ADDR,
      dayKey: today,
      dailyFilledBatches: sameDay ? Number(parsed.dailyFilledBatches || 0) : 0,
      totalFilledBatches: Number(parsed.totalFilledBatches || 0),
      uniquePoolsGenerated: Number(parsed.uniquePoolsGenerated || 0),
    };
  } catch {
    return {
      marketAddress: MARKET_ADDR,
      dayKey: today,
      dailyFilledBatches: 0,
      totalFilledBatches: 0,
      uniquePoolsGenerated: 0,
    };
  }
}

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function checkWalletReadiness(wallets: DemoWalletSet): Promise<{
  ok: boolean;
  minBuyerTbnb: number;
  minSellerTbnb: number;
  operatorsOk: boolean;
  reasons: string[];
}> {
  const reasons: string[] = [];
  const buyerBals = await Promise.all(
    wallets.buyers.map(async (w) => ({
      label: w.label,
      tbnb: Number(formatEther(await publicClient.getBalance({ address: w.address }))),
      op: await publicClient.readContract({
        address: CUSDC_ADDR,
        abi: ERC7984_ABI,
        functionName: "isOperator",
        args: [w.address, MARKET_ADDR],
      }),
    })),
  );
  const sellerBals = await Promise.all(
    wallets.sellers.map(async (w) => ({
      label: w.label,
      tbnb: Number(formatEther(await publicClient.getBalance({ address: w.address }))),
      op: await publicClient.readContract({
        address: CWBNB_ADDR,
        abi: ERC7984_ABI,
        functionName: "isOperator",
        args: [w.address, MARKET_ADDR],
      }),
    })),
  );

  let minBuyerTbnb = Infinity;
  let minSellerTbnb = Infinity;
  let operatorsOk = true;

  for (const b of buyerBals) {
    if (b.tbnb < minBuyerTbnb) minBuyerTbnb = b.tbnb;
    if (b.tbnb < MIN_BUYER_TBNB) reasons.push(`${b.label} low tBNB (${b.tbnb.toFixed(5)} < ${MIN_BUYER_TBNB})`);
    if (!b.op) {
      operatorsOk = false;
      reasons.push(`${b.label} cUSDCMock operator expired/off`);
    }
  }
  for (const s of sellerBals) {
    if (s.tbnb < minSellerTbnb) minSellerTbnb = s.tbnb;
    if (s.tbnb < MIN_SELLER_TBNB) reasons.push(`${s.label} low tBNB (${s.tbnb.toFixed(5)} < ${MIN_SELLER_TBNB})`);
    if (!s.op) {
      operatorsOk = false;
      reasons.push(`${s.label} cWBNB operator expired/off`);
    }
  }

  return {
    ok: reasons.length === 0,
    minBuyerTbnb: Number(minBuyerTbnb.toFixed(6)),
    minSellerTbnb: Number(minSellerTbnb.toFixed(6)),
    operatorsOk,
    reasons,
  };
}

/**
 * Generates and FHE-encrypts a fresh, single-use set of 6 CSPRNG counterparty quotes.
 *
 * Anti-subtraction tick placement:
 *   - Buy tier 0 (priority cover): L19..L21 — mixes unknown random volume into A_p above center
 *   - Buy tier 1 (crossing mid):   L16..L18 — ensures crossing and marginal-tier entropy
 *   - Buy tier 2 (lower support):  L15..L16 — deepens lower book
 *   - Sell tier 0 (priority cover): L12..L14 — mixes unknown random volume into seller priority A_p
 *   - Sell tier 1 (crossing mid):   L15..L16 — crosses buyer bids cleanly
 *   - Sell tier 2 (upper offer):    L16..L18 — adds upper-side clearing depth
 *
 * Plaintext lot sizes and tick levels are NEVER logged or persisted to disk.
 */
async function encryptFreshDynamicBatch(
  wallets: DemoWalletSet,
  poolId: number,
): Promise<EncryptedBatchPoolSlot> {
  const fheChain = { ...fheBscTestnet, network: PRIMARY_RPC, relayerUrl: RELAYER_URL };
  const walletClient = createWalletClient({
    account: privateKeyToAccount(wallets.buyers[0].privateKey),
    chain: bscTestnet,
    transport: rpcTransport,
  });
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  const shuffledBuyers = shuffleCrypto(wallets.buyers);
  const shuffledSells = shuffleCrypto(wallets.sellers);
  const buyLots = drawBoundedSideLots();
  const sellLots = drawBoundedSideLots();

  const buySpec = [
    { wallet: shuffledBuyers[0], side: "buy" as const, tierOrder: 0, lots: buyLots[0], limitLevel: pickRandom([19, 20, 21]) },
    { wallet: shuffledBuyers[1], side: "buy" as const, tierOrder: 1, lots: buyLots[1], limitLevel: pickRandom([16, 17, 18]) },
    { wallet: shuffledBuyers[2], side: "buy" as const, tierOrder: 2, lots: buyLots[2], limitLevel: pickRandom([15, 16]) },
  ];
  const sellSpec = [
    { wallet: shuffledSells[0], side: "sell" as const, tierOrder: 0, lots: sellLots[0], limitLevel: pickRandom([12, 13, 14]) },
    { wallet: shuffledSells[1], side: "sell" as const, tierOrder: 1, lots: sellLots[1], limitLevel: pickRandom([15, 16]) },
    { wallet: shuffledSells[2], side: "sell" as const, tierOrder: 2, lots: sellLots[2], limitLevel: pickRandom([16, 17, 18]) },
  ];

  const tBatch = Date.now();
  const buys: EncryptedQuote[] = [];
  const sells: EncryptedQuote[] = [];

  try {
    for (const s of [...buySpec, ...sellSpec]) {
      const enc = await sdk.encrypt(
        {
          values: [
            { type: "euint64", value: BigInt(s.lots) },
            { type: "euint8", value: BigInt(s.limitLevel) },
          ],
          contractAddress: MARKET_ADDR,
          userAddress: s.wallet.address,
        },
        { timeout: 120_000 },
      );
      const item: EncryptedQuote = {
        wallet: s.wallet,
        side: s.side,
        tierOrder: s.tierOrder,
        encryptedQuantity: enc.encryptedValues[0] as Hex,
        encryptedLimit: enc.encryptedValues[1] as Hex,
        inputProof: enc.inputProof as Hex,
      };
      if (s.side === "buy") buys.push(item);
      else sells.push(item);
    }
  } finally {
    sdk.dispose();
  }

  console.log(
    `[demo-mm] encrypted fresh single-use CSPRNG pool #${poolId} (6 quotes, sizes/ticks redacted, ${Date.now() - tBatch}ms)`,
  );
  return { poolId, createdAt: Date.now(), buys, sells };
}

async function main() {
  if (!DEMO_WALLETS_FILE || !fs.existsSync(DEMO_WALLETS_FILE)) {
    throw new Error("DEMO_WALLETS_FILE env var is required and must point to the 6-wallet JSON file.");
  }

  const wallets = JSON.parse(fs.readFileSync(DEMO_WALLETS_FILE, "utf8")) as DemoWalletSet;
  const demoAddressSet = new Set<string>(
    [...wallets.buyers, ...wallets.sellers].map((w) => w.address.toLowerCase()),
  );

  const counters = loadCounters();
  const quoteQueue: EncryptedBatchPoolSlot[] = [];
  let refillPromise: Promise<void> | null = null;
  let nextPoolId = counters.uniquePoolsGenerated + 1;

  const triggerBackgroundRefill = () => {
    if (refillPromise || quoteQueue.length >= QUEUE_TARGET_DEPTH) return;
    refillPromise = (async () => {
      try {
        while (quoteQueue.length < QUEUE_TARGET_DEPTH) {
          const slot = await encryptFreshDynamicBatch(wallets, nextPoolId++);
          quoteQueue.push(slot);
          counters.uniquePoolsGenerated += 1;
          saveCounters(counters);
        }
      } catch (err) {
        console.error(
          "[demo-mm] background pool encryption error:",
          err instanceof Error ? err.message : String(err),
        );
      } finally {
        refillPromise = null;
      }
    })();
  };

  console.log(
    `[demo-mm] warming initial CSPRNG single-use quote pool (depth=${QUEUE_TARGET_DEPTH}, range=${MIN_LOT_SIZE}-${MAX_LOT_SIZE} lots, cap=${MAX_SIDE_TOTAL_LOTS}/side)...`,
  );
  const firstSlot = await encryptFreshDynamicBatch(wallets, nextPoolId++);
  quoteQueue.push(firstSlot);
  counters.uniquePoolsGenerated += 1;
  saveCounters(counters);
  triggerBackgroundRefill();

  // Per-batch assigned single-use quote slot (guarantees retries within the same batch never mix pools,
  // while distinct batches NEVER reuse a ciphertext handle).
  const activeBatchSlot = new Map<bigint, EncryptedBatchPoolSlot>();
  const sentWalletsByBatch = new Map<bigint, Set<string>>();
  const completedBatches = new Set<bigint>();

  let lastCheckedOrderId = await publicClient.readContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "nOrders",
  });
  let pollCounter = 0;
  let readiness = await checkWalletReadiness(wallets);
  if (!readiness.ok) {
    console.warn("[demo-mm] readiness degraded on startup:", readiness.reasons.join("; "));
  }

  let stopping = false;
  process.on("SIGINT", () => {
    stopping = true;
  });
  process.on("SIGTERM", () => {
    stopping = true;
  });

  console.log(
    `[demo-mm] watching ${MARKET_ADDR} from order #${lastCheckedOrderId} (poll=${POLL_MS}ms, dailyCap=${MAX_DAILY_BATCHES}, mode=csprng-dynamic-v6)`,
  );

  while (!stopping) {
    try {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== counters.dayKey) {
        counters.dayKey = today;
        counters.dailyFilledBatches = 0;
        saveCounters(counters);
      }

      if (pollCounter > 0 && pollCounter % 15 === 0) {
        readiness = await checkWalletReadiness(wallets);
      }
      pollCounter += 1;

      if (quoteQueue.length < QUEUE_TARGET_DEPTH) {
        triggerBackgroundRefill();
      }

      const totalOrders = await publicClient.readContract({
        address: MARKET_ADDR,
        abi: MARKET_ABI,
        functionName: "nOrders",
      });

      const externalBatches = new Set<bigint>();
      while (lastCheckedOrderId < totalOrders) {
        const r = await publicClient.readContract({
          address: MARKET_ADDR,
          abi: MARKET_ABI,
          functionName: "receipt",
          args: [lastCheckedOrderId],
        });
        if (!demoAddressSet.has(r.owner.toLowerCase())) {
          console.log(
            `[demo-mm] detected EXTERNAL ${r.buy ? "BUY" : "SELL"} order #${lastCheckedOrderId} by ${r.owner} in batch #${r.batch}`,
          );
          externalBatches.add(r.batch);
        }
        lastCheckedOrderId += 1n;
      }

      for (const batchId of sentWalletsByBatch.keys()) {
        if (!completedBatches.has(batchId)) externalBatches.add(batchId);
      }

      for (const batchId of externalBatches) {
        if (completedBatches.has(batchId)) continue;
        if (!sentWalletsByBatch.has(batchId) && counters.dailyFilledBatches >= MAX_DAILY_BATCHES) {
          console.warn(`[demo-mm] daily cap (${MAX_DAILY_BATCHES}) reached; skipping batch #${batchId}`);
          continue;
        }
        const [info, counts, blk] = await Promise.all([
          publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [batchId] }),
          publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [batchId] }),
          publicClient.getBlock(),
        ]);

        const state = info[0];
        const closeAt = info[1];
        const ladderId = info[3] as Hex;
        const secondsLeft = Number(closeAt - blk.timestamp);
        if (state !== 1 || secondsLeft < 6) {
          console.log(`[demo-mm] batch #${batchId} state=${state} secondsLeft=${secondsLeft}; closing tracking`);
          completedBatches.add(batchId);
          sentWalletsByBatch.delete(batchId);
          activeBatchSlot.delete(batchId);
          continue;
        }

        // Assign a dedicated single-use CSPRNG quote slot to this batch (never reused in another batch)
        let slot = activeBatchSlot.get(batchId);
        if (!slot) {
          slot = quoteQueue.shift();
          if (!slot) {
            console.log(`[demo-mm] queue empty for batch #${batchId}; encrypting on-demand fresh CSPRNG pool...`);
            slot = await encryptFreshDynamicBatch(wallets, nextPoolId++);
            counters.uniquePoolsGenerated += 1;
            saveCounters(counters);
          }
          activeBatchSlot.set(batchId, slot);
          triggerBackgroundRefill();
        }

        const alreadySent = sentWalletsByBatch.get(batchId) ?? new Set<string>();
        const alreadySentBuys = slot.buys.filter((q) => alreadySent.has(q.wallet.address.toLowerCase())).length;
        const alreadySentSells = slot.sells.filter((q) => alreadySent.has(q.wallet.address.toLowerCase())).length;
        const { neededBuys, neededSells } = computeDemoCoverTargets({
          currentBids: Number(counts[0]),
          currentAsks: Number(counts[1]),
          alreadySentBuys,
          alreadySentSells,
          minCoverPerSide: MIN_COVER_PER_SIDE,
          maxOrdersPerSide: MAX_ORDERS_PER_SIDE,
        });
        const buyCandidates = slot.buys
          .filter((q) => !alreadySent.has(q.wallet.address.toLowerCase()))
          .slice(0, neededBuys);
        const sellCandidates = slot.sells
          .filter((q) => !alreadySent.has(q.wallet.address.toLowerCase()))
          .slice(0, neededSells);
        const toSend = [...buyCandidates, ...sellCandidates];
        if (toSend.length === 0) {
          completedBatches.add(batchId);
          sentWalletsByBatch.delete(batchId);
          activeBatchSlot.delete(batchId);
          continue;
        }

        const isNewBatch = !sentWalletsByBatch.has(batchId);
        sentWalletsByBatch.set(batchId, alreadySent);
        const gasPrice = await getGasPrice();
        console.log(
          `[demo-mm] backfilling batch #${batchId} with single-use pool #${slot.poolId} (${secondsLeft}s left, minCover=${MIN_COVER_PER_SIDE}): +${buyCandidates.length} buys, +${sellCandidates.length} sells`,
        );

        const settled = await Promise.allSettled(
          toSend.map(async (q) => {
            const wc = createWalletClient({
              account: privateKeyToAccount(q.wallet.privateKey),
              chain: bscTestnet,
              transport: rpcTransport,
            });
            const fn = q.side === "buy" ? "submitBuy" : "submitSell";
            const hash = await wc.writeContract({
              address: MARKET_ADDR,
              abi: MARKET_ABI,
              functionName: fn,
              args: [ladderId, batchId, q.encryptedQuantity, q.encryptedLimit, q.inputProof],
              value: ORDER_FEE_WEI,
              gas: q.side === "buy" ? 8_500_000n : 6_800_000n,
              gasPrice,
            });
            const rcpt = await publicClient.waitForTransactionReceipt({
              hash,
              timeout: 35_000,
            });
            if (rcpt.status !== "success") {
              throw new Error(`${q.wallet.label} ${fn} reverted on-chain (${hash})`);
            }
            console.log(
              `[demo-mm] confirmed ${q.wallet.label} ${fn} batch #${batchId} (pool #${slot!.poolId}, block ${rcpt.blockNumber}): ${hash}`,
            );
            return q.wallet.address.toLowerCase();
          }),
        );

        let allOk = true;
        for (const res of settled) {
          if (res.status === "fulfilled") {
            alreadySent.add(res.value);
          } else {
            allOk = false;
            console.error(
              `[demo-mm] leg failed in batch #${batchId}:`,
              res.reason instanceof Error ? res.reason.message : String(res.reason),
            );
          }
        }
        if (isNewBatch && alreadySent.size > 0) {
          counters.dailyFilledBatches += 1;
          counters.totalFilledBatches += 1;
          saveCounters(counters);
        }
        if (allOk) {
          completedBatches.add(batchId);
          sentWalletsByBatch.delete(batchId);
          activeBatchSlot.delete(batchId);
        }
        readiness = await checkWalletReadiness(wallets);
      }

      writeHealth(readiness.ok, {
        last_checked_order: Number(lastCheckedOrderId),
        daily_filled_batches: counters.dailyFilledBatches,
        daily_cap: MAX_DAILY_BATCHES,
        total_filled_batches: counters.totalFilledBatches,
        min_cover_per_side: MIN_COVER_PER_SIDE,
        receipt_confirmed: true,
        queued_fresh_pools: quoteQueue.length,
        unique_pools_generated: counters.uniquePoolsGenerated,
        min_buyer_tbnb: readiness.minBuyerTbnb,
        min_seller_tbnb: readiness.minSellerTbnb,
        operators_ok: readiness.operatorsOk,
        ...(readiness.reasons.length > 0 ? { degraded_reasons: readiness.reasons } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[demo-mm] poll error:", msg);
      writeHealth(false, { last_error: msg.slice(0, 240) });
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  console.log("[demo-mm] stopped cleanly");
}

const isDirectRun =
  process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isDirectRun) {
  main().catch((err) => {
    console.error("[demo-mm] fatal:", err);
    process.exit(1);
  });
}
