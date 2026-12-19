/**
 * Event-triggered instant-counterparty demo market maker for Callbook Exchange (BSC Testnet, Chain 97).
 *
 * Runs as a separate process from the 128 MB keeper so heavy TFHE encryption never increases
 * keeper RSS. Pre-encrypts 3 buyer + 3 seller orders across 6 distinct, side-separated demo
 * wallets on startup (ciphertexts bind only to (market, trader), not batchId).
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
 *   - Daily batch cap (MAX_DAILY_BATCHES) to prevent testnet gas griefing.
 *   - Atomic svc-state-v1 heartbeat file (MM_STATE_FILE) for operations monitoring.
 */

import fs from "node:fs";
import {
  createPublicClient,
  createWalletClient,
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
const DEMO_WALLETS_FILE = process.env.DEMO_WALLETS_FILE;
const STATE_FILE = process.env.MM_STATE_FILE?.trim();
const POLL_MS = Number(process.env.POLL_INTERVAL_MS || "4000");
const MAX_DAILY_BATCHES = Number(process.env.MAX_DAILY_BATCHES || "20");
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

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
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

  console.log(`[demo-mm] warming pre-encrypted counterparty pool for market ${MARKET_ADDR}...`);
  const quotes = await preEncryptCounterparties(wallets);
  const buyQuotes = quotes.filter((q) => q.side === "buy");
  const sellQuotes = quotes.filter((q) => q.side === "sell");

  const supportedBatches = new Set<bigint>();
  let lastCheckedOrderId = await publicClient.readContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "nOrders",
  });
  let dayKey = new Date().toISOString().slice(0, 10);
  let dailyFilledBatches = 0;
  let totalFilledBatches = 0;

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

      for (const batchId of externalBatches) {
        if (supportedBatches.has(batchId)) continue;
        if (dailyFilledBatches >= MAX_DAILY_BATCHES) {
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
          console.log(`[demo-mm] batch #${batchId} state=${state} secondsLeft=${secondsLeft}; too late to backfill`);
          continue;
        }

        const neededBuys = Math.max(0, 3 - Number(counts[0]));
        const neededSells = Math.max(0, 3 - Number(counts[1]));
        const toSend = [...buyQuotes.slice(0, neededBuys), ...sellQuotes.slice(0, neededSells)];
        if (toSend.length === 0) {
          supportedBatches.add(batchId);
          continue;
        }

        supportedBatches.add(batchId);
        dailyFilledBatches += 1;
        totalFilledBatches += 1;
        const gasPrice = await getGasPrice();
        console.log(
          `[demo-mm] backfilling batch #${batchId} (${secondsLeft}s left): +${neededBuys} buys, +${neededSells} sells`,
        );

        await Promise.all(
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
          }),
        );
      }

      writeHealth(true, {
        last_checked_order: Number(lastCheckedOrderId),
        daily_filled_batches: dailyFilledBatches,
        total_filled_batches: totalFilledBatches,
        pre_encrypted_quotes: quotes.length,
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
