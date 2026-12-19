/**
 * Event-triggered instant-counterparty demo market maker for Callbook Exchange (BSC Testnet, Chain 97).
 *
 * Runs as a separate process from the 128 MB keeper so heavy TFHE encryption never increases
 * keeper RSS. Pre-encrypts 3 buyer + 3 seller orders across 6 distinct, side-separated demo
 * wallets (and caches the ciphertexts + daily counters to disk so container restarts resume in <1s).
 *
 * Whenever an EXTERNAL trader submits an order into an OPEN batch that has not yet reached
 * the 3-bid / 3-ask quorum, this bot immediately broadcasts the pre-encrypted counterparties
 * inside the same 60-second window so a single external test order clears as SETTLED instead
 * of fast-cancelling to REFUNDING.
 *
 * Safeguards:
 *   - 6 separate wallets (3 buyers, 3 sellers) — never self-crosses on the same address.
 *   - Small lot sizes (total < 10,000-lot minAnchorVolume) centered around L16 so demo orders
 *     do not drift the rolling ladder center.
 *   - Persistent daily batch cap (MAX_DAILY_BATCHES) + quote cache across restarts.
 *   - Per-wallet tBNB balance & ERC-7984 isOperator pre-checks reported in svc-state-v1 health file.
 *   - Partial-failure resilient broadcast via Promise.allSettled (retries missing legs on next poll).
 */

import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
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

const RPC_URL = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB_ADDR = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const CUSDC_ADDR = (process.env.CUSDC_ADDRESS || "0xbD875FBC6048461f703691793049Da082CeF9e78") as Address;
const DEMO_WALLETS_FILE = process.env.DEMO_WALLETS_FILE;
const STATE_FILE = process.env.MM_STATE_FILE?.trim();
const CACHE_FILE =
  process.env.MM_CACHE_FILE?.trim() ||
  (STATE_FILE ? path.join(path.dirname(STATE_FILE), "demo-mm-cache.json") : "");
const POLL_MS = Number(process.env.POLL_INTERVAL_MS || "4000");
const MAX_DAILY_BATCHES = Number(process.env.MAX_DAILY_BATCHES || "20");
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

interface PreEncryptedQuote {
  wallet: WalletEntry;
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
}

interface PersistedCache {
  marketAddress: Address;
  dayKey: string;
  dailyFilledBatches: number;
  totalFilledBatches: number;
  quotes: Array<{
    address: Address;
    side: "buy" | "sell";
    lots: number;
    limitLevel: number;
    encryptedQuantity: Hex;
    encryptedLimit: Hex;
    inputProof: Hex;
  }>;
}

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL, { timeout: 15_000, retryCount: 2 }),
});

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

function saveCache(
  dayKey: string,
  dailyFilledBatches: number,
  totalFilledBatches: number,
  quotes: PreEncryptedQuote[],
) {
  if (!CACHE_FILE) return;
  try {
    const payload: PersistedCache = {
      marketAddress: MARKET_ADDR,
      dayKey,
      dailyFilledBatches,
      totalFilledBatches,
      quotes: quotes.map((q) => ({
        address: q.wallet.address,
        side: q.side,
        lots: q.lots,
        limitLevel: q.limitLevel,
        encryptedQuantity: q.encryptedQuantity,
        encryptedLimit: q.encryptedLimit,
        inputProof: q.inputProof,
      })),
    };
    const tmp = `${CACHE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
    fs.renameSync(tmp, CACHE_FILE);
  } catch {
    // Best-effort cache persistence
  }
}

function loadCache(wallets: DemoWalletSet): {
  quotes: PreEncryptedQuote[] | null;
  dayKey: string;
  dailyFilledBatches: number;
  totalFilledBatches: number;
} {
  const today = new Date().toISOString().slice(0, 10);
  if (!CACHE_FILE || !fs.existsSync(CACHE_FILE)) {
    return { quotes: null, dayKey: today, dailyFilledBatches: 0, totalFilledBatches: 0 };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as PersistedCache;
    if (parsed.marketAddress.toLowerCase() !== MARKET_ADDR.toLowerCase()) {
      return { quotes: null, dayKey: today, dailyFilledBatches: 0, totalFilledBatches: 0 };
    }
    const walletByAddr = new Map<string, WalletEntry>(
      [...wallets.buyers, ...wallets.sellers].map((w) => [w.address.toLowerCase(), w]),
    );
    const hydrated: PreEncryptedQuote[] = [];
    for (const q of parsed.quotes ?? []) {
      const w = walletByAddr.get(q.address.toLowerCase());
      if (!w) return { quotes: null, dayKey: today, dailyFilledBatches: 0, totalFilledBatches: 0 };
      hydrated.push({
        wallet: w,
        side: q.side,
        lots: q.lots,
        limitLevel: q.limitLevel,
        encryptedQuantity: q.encryptedQuantity,
        encryptedLimit: q.encryptedLimit,
        inputProof: q.inputProof,
      });
    }
    const sameDay = parsed.dayKey === today;
    return {
      quotes: hydrated.length === 6 ? hydrated : null,
      dayKey: today,
      dailyFilledBatches: sameDay ? parsed.dailyFilledBatches : 0,
      totalFilledBatches: parsed.totalFilledBatches ?? 0,
    };
  } catch {
    return { quotes: null, dayKey: today, dailyFilledBatches: 0, totalFilledBatches: 0 };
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

async function preEncryptCounterparties(wallets: DemoWalletSet): Promise<PreEncryptedQuote[]> {
  const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
  const walletClient = createWalletClient({
    account: privateKeyToAccount(wallets.buyers[0].privateKey),
    chain: bscTestnet,
    transport: http(RPC_URL, { timeout: 15_000 }),
  });
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  // Small lots centered tightly around L16 (center price) so external bids/asks cross cleanly
  // while keeping total batch volume well below 10,000-lot minAnchorVolume.
  const spec: Array<{ wallet: WalletEntry; side: "buy" | "sell"; lots: number; limitLevel: number }> = [
    { wallet: wallets.buyers[0], side: "buy", lots: 80, limitLevel: 17 },
    { wallet: wallets.buyers[1], side: "buy", lots: 90, limitLevel: 16 },
    { wallet: wallets.buyers[2], side: "buy", lots: 100, limitLevel: 15 },
    { wallet: wallets.sellers[0], side: "sell", lots: 80, limitLevel: 15 },
    { wallet: wallets.sellers[1], side: "sell", lots: 90, limitLevel: 16 },
    { wallet: wallets.sellers[2], side: "sell", lots: 100, limitLevel: 17 },
  ];

  const quotes: PreEncryptedQuote[] = [];
  try {
    for (const s of spec) {
      const t0 = Date.now();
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
      console.log(
        `[demo-mm] pre-encrypted ${s.wallet.label} ${s.side.toUpperCase()} ${s.lots}@L${s.limitLevel} (${Date.now() - t0}ms)`,
      );
      quotes.push({
        ...s,
        encryptedQuantity: enc.encryptedValues[0] as Hex,
        encryptedLimit: enc.encryptedValues[1] as Hex,
        inputProof: enc.inputProof as Hex,
      });
    }
  } finally {
    sdk.dispose();
  }
  return quotes;
}

async function main() {
  if (!DEMO_WALLETS_FILE || !fs.existsSync(DEMO_WALLETS_FILE)) {
    throw new Error("DEMO_WALLETS_FILE env var is required and must point to the 6-wallet JSON file.");
  }

  const wallets = JSON.parse(fs.readFileSync(DEMO_WALLETS_FILE, "utf8")) as DemoWalletSet;
  const demoAddressSet = new Set<string>(
    [...wallets.buyers, ...wallets.sellers].map((w) => w.address.toLowerCase()),
  );

  const cached = loadCache(wallets);
  let quotes: PreEncryptedQuote[];
  if (cached.quotes) {
    quotes = cached.quotes;
    console.log(`[demo-mm] loaded ${quotes.length} cached pre-encrypted quotes from ${CACHE_FILE} (instant start)`);
  } else {
    console.log(`[demo-mm] warming pre-encrypted counterparty pool for market ${MARKET_ADDR}...`);
    quotes = await preEncryptCounterparties(wallets);
    saveCache(cached.dayKey, cached.dailyFilledBatches, cached.totalFilledBatches, quotes);
  }
  const buyQuotes = quotes.filter((q) => q.side === "buy");
  const sellQuotes = quotes.filter((q) => q.side === "sell");

  // Track which demo addresses already submitted into each batch so partial failures can safely retry missing legs.
  const sentWalletsByBatch = new Map<bigint, Set<string>>();
  const completedBatches = new Set<bigint>();
  let lastCheckedOrderId = await publicClient.readContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "nOrders",
  });
  let dayKey = cached.dayKey;
  let dailyFilledBatches = cached.dailyFilledBatches;
  let totalFilledBatches = cached.totalFilledBatches;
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
    `[demo-mm] watching ${MARKET_ADDR} from order #${lastCheckedOrderId} (poll=${POLL_MS}ms, dailyCap=${MAX_DAILY_BATCHES})`,
  );

  while (!stopping) {
    try {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== dayKey) {
        dayKey = today;
        dailyFilledBatches = 0;
        saveCache(dayKey, dailyFilledBatches, totalFilledBatches, quotes);
      }

      if (pollCounter > 0 && pollCounter % 15 === 0) {
        readiness = await checkWalletReadiness(wallets);
      }
      pollCounter += 1;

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

      // Also retry any in-progress batch where a previous leg failed
      for (const batchId of sentWalletsByBatch.keys()) {
        if (!completedBatches.has(batchId)) externalBatches.add(batchId);
      }

      for (const batchId of externalBatches) {
        if (completedBatches.has(batchId)) continue;
        if (!sentWalletsByBatch.has(batchId) && dailyFilledBatches >= MAX_DAILY_BATCHES) {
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
          continue;
        }

        const alreadySent = sentWalletsByBatch.get(batchId) ?? new Set<string>();
        const neededBuys = Math.max(0, 3 - Number(counts[0]));
        const neededSells = Math.max(0, 3 - Number(counts[1]));
        const buyCandidates = buyQuotes.filter((q) => !alreadySent.has(q.wallet.address.toLowerCase())).slice(0, neededBuys);
        const sellCandidates = sellQuotes.filter((q) => !alreadySent.has(q.wallet.address.toLowerCase())).slice(0, neededSells);
        const toSend = [...buyCandidates, ...sellCandidates];
        if (toSend.length === 0) {
          completedBatches.add(batchId);
          sentWalletsByBatch.delete(batchId);
          continue;
        }

        const isNewBatch = !sentWalletsByBatch.has(batchId);
        sentWalletsByBatch.set(batchId, alreadySent);
        const gasPrice = await getGasPrice();
        console.log(
          `[demo-mm] backfilling batch #${batchId} (${secondsLeft}s left): +${buyCandidates.length} buys, +${sellCandidates.length} sells`,
        );

        const settled = await Promise.allSettled(
          toSend.map(async (q) => {
            const wc = createWalletClient({
              account: privateKeyToAccount(q.wallet.privateKey),
              chain: bscTestnet,
              transport: http(RPC_URL, { timeout: 15_000, retryCount: 1 }),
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
            console.log(`[demo-mm] sent ${q.wallet.label} ${fn} batch #${batchId}: ${hash}`);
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
          dailyFilledBatches += 1;
          totalFilledBatches += 1;
          saveCache(dayKey, dailyFilledBatches, totalFilledBatches, quotes);
        }
        if (allOk) {
          completedBatches.add(batchId);
          sentWalletsByBatch.delete(batchId);
        }
        readiness = await checkWalletReadiness(wallets);
      }

      writeHealth(readiness.ok, {
        last_checked_order: Number(lastCheckedOrderId),
        daily_filled_batches: dailyFilledBatches,
        total_filled_batches: totalFilledBatches,
        pre_encrypted_quotes: quotes.length,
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

main().catch((err) => {
  console.error("[demo-mm] fatal:", err);
  process.exit(1);
});
