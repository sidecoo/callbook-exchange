import {
  createPublicClient,
  createWalletClient,
  http,
  isHex,
  parseAbi,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bsc, bscTestnet } from "viem/chains";
import { TWO_SIDED_MARKET_ABI } from "./abi.js";
import {
  BatchState,
  type BatchCounts,
  type BatchInfo,
  type BatchResult,
  type DecryptionBundle,
  type MarketAdapter,
  type OrderSummary,
} from "./stateMachine.js";

export interface LiveClientConfig {
  rpcUrl: string;
  chainId: number;
  marketAddress: Address;
  privateKey: Hex;
  payoutAddress?: Address;
  relayerUrl: string;
  kmsVerifierAddress?: Address;
  minGasPriceWei?: bigint;
  rpcTimeoutMs?: number;
  relayerTimeoutMs?: number;
  receiptTimeoutMs?: number;
  maxCachedBatches?: number;
}

export const DEFAULT_KMS_VERIFIER_CHAIN_97: Address = "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB";
export const DEFAULT_MIN_GAS_PRICE_CHAIN_97 = 100_000_000n; // 0.1 gwei minimum on BSC Testnet

const MULTICALL_CHUNK_SIZE = 100;
const KMS_CONTEXT_TTL_MS = 15 * 60 * 1000;
const KMS_VERIFIER_ABI = parseAbi(["function getCurrentKmsContextId() view returns (uint256)"]);

export function encodeKmsExtraDataV1(contextId: bigint): { requestExtraData: Hex; proofExtraData: Hex } {
  if (contextId === 0n) {
    return { requestExtraData: "0x00", proofExtraData: "0x" };
  }
  const hex = `0x01${contextId.toString(16).padStart(64, "0")}` as Hex;
  return { requestExtraData: hex, proofExtraData: hex };
}

export function assemblePublicDecryptionProof(
  signatures: readonly string[],
  proofExtraData: Hex,
): Hex {
  if (signatures.length === 0 || signatures.length > 255) {
    throw new Error(`Invalid KMS signature count: ${signatures.length}`);
  }
  const countHex = signatures.length.toString(16).padStart(2, "0");
  const sigsHex = signatures
    .map((s) => {
      const clean = s.startsWith("0x") ? s.slice(2) : s;
      if (clean.length !== 130 || !/^[0-9a-fA-F]+$/.test(clean)) {
        throw new Error(`Invalid KMS signature length (${clean.length} hex chars)`);
      }
      return clean;
    })
    .join("");
  const extraClean = proofExtraData.startsWith("0x") ? proofExtraData.slice(2) : proofExtraData;
  return `0x${countHex}${sigsHex}${extraClean}` as Hex;
}

export interface RelayerV2DecryptOptions {
  relayerUrl: string;
  handles: readonly `0x${string}`[];
  requestExtraData: Hex;
  proofExtraData: Hex;
  timeoutMs?: number;
  pollIntervalMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Zama Relayer v2 async public-decrypt client (POST /v2/public-decrypt -> 202 jobId -> GET poll -> assembled proof).
 */
export async function fetchRelayerV2PublicDecrypt(opts: RelayerV2DecryptOptions): Promise<DecryptionBundle> {
  const fetchFn = opts.fetchFn ?? fetch;
  const baseUrl = opts.relayerUrl.replace(/\/$/, "");
  const endpoint = `${baseUrl}/v2/public-decrypt`;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const defaultPollMs = opts.pollIntervalMs ?? 1_500;
  const deadlineAt = Date.now() + timeoutMs;

  const sleep = async (ms: number) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw new Error("Relayer v2 public-decrypt timeout");
    await new Promise((r) => setTimeout(r, Math.min(ms, remaining)));
  };

  const parseRetryAfterMs = (resp: Response, fallbackMs: number): number => {
    const raw = resp.headers.get("retry-after");
    if (!raw) return fallbackMs;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs >= 0) return Math.max(500, Math.min(10_000, Math.round(secs * 1000)));
    return fallbackMs;
  };

  // Phase 1: POST /v2/public-decrypt to enqueue job
  let jobId: string | null = null;
  let postAttempt = 0;
  while (Date.now() < deadlineAt && !jobId) {
    postAttempt += 1;
    const remaining = Math.max(2_000, deadlineAt - Date.now());
    const resp = await fetchFn(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(Math.min(15_000, remaining)),
      body: JSON.stringify({
        ciphertextHandles: [...opts.handles],
        extraData: opts.requestExtraData,
      }),
    });

    if (resp.status === 202) {
      const body = (await resp.json()) as { result?: { jobId?: unknown } };
      if (typeof body?.result?.jobId !== "string" || body.result.jobId.length === 0) {
        throw new Error("Relayer v2 public-decrypt 202 missing result.jobId");
      }
      jobId = body.result.jobId;
      await sleep(parseRetryAfterMs(resp, defaultPollMs));
      break;
    }

    if (resp.status === 429 || resp.status === 503) {
      const waitMs = parseRetryAfterMs(resp, Math.min(8_000, defaultPollMs * postAttempt));
      await sleep(waitMs);
      continue;
    }

    const errText = await resp.text().catch(() => "");
    throw new Error(`Relayer v2 public-decrypt POST HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  if (!jobId) {
    throw new Error("Relayer v2 public-decrypt timeout before jobId issued");
  }

  // Phase 2: Poll GET /v2/public-decrypt/{jobId}
  const jobUrl = `${endpoint}/${encodeURIComponent(jobId)}`;
  let pollAttempt = 0;
  while (Date.now() < deadlineAt) {
    pollAttempt += 1;
    const remaining = Math.max(2_000, deadlineAt - Date.now());
    const resp = await fetchFn(jobUrl, {
      method: "GET",
      signal: AbortSignal.timeout(Math.min(15_000, remaining)),
    });

    if (resp.status === 200) {
      const body = (await resp.json()) as {
        status?: unknown;
        result?: { decryptedValue?: unknown; signatures?: unknown; extraData?: unknown };
      };
      const res = body?.result;
      if (
        body?.status !== "succeeded" ||
        typeof res?.decryptedValue !== "string" ||
        !Array.isArray(res?.signatures) ||
        res.signatures.length === 0
      ) {
        throw new Error("Relayer v2 public-decrypt 200 response missing decryptedValue or signatures");
      }
      const cleartexts = (
        res.decryptedValue.startsWith("0x") ? res.decryptedValue : `0x${res.decryptedValue}`
      ) as Hex;
      if (!isHex(cleartexts) || cleartexts.length < 4) {
        throw new Error("Relayer v2 public-decrypt returned malformed decryptedValue hex");
      }
      const proof = assemblePublicDecryptionProof(
        res.signatures.map(String),
        opts.proofExtraData,
      );
      return { cleartexts, proof };
    }

    if (resp.status === 202) {
      await sleep(parseRetryAfterMs(resp, defaultPollMs));
      continue;
    }

    if (resp.status === 503 || resp.status === 429) {
      await sleep(parseRetryAfterMs(resp, Math.min(8_000, defaultPollMs * Math.min(pollAttempt, 4))));
      continue;
    }

    const errText = await resp.text().catch(() => "");
    throw new Error(`Relayer v2 public-decrypt GET HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  throw new Error(`Relayer v2 public-decrypt timeout polling job ${jobId}`);
}

export class ViemMarketAdapter implements MarketAdapter {
  private readonly publicClient;
  private readonly walletClient;
  private readonly account;
  private readonly market: Address;
  private readonly payout: Address;
  private readonly relayerUrl: string;
  private readonly kmsVerifierAddress: Address | undefined;
  private readonly minGasPriceWei: bigint;
  private readonly chain: Chain;
  private readonly relayerTimeoutMs: number;
  private readonly receiptTimeoutMs: number;
  private readonly maxCachedBatches: number;
  private lastScannedOrderId = 0n;
  private cachedKmsContext: { id: bigint; fetchedAt: number } | null = null;
  private readonly ordersByBatch = new Map<bigint, OrderSummary[]>();

  constructor(cfg: LiveClientConfig) {
    const rpcTimeoutMs = cfg.rpcTimeoutMs ?? 15_000;
    this.relayerTimeoutMs = cfg.relayerTimeoutMs ?? 60_000;
    this.receiptTimeoutMs = cfg.receiptTimeoutMs ?? 60_000;
    this.maxCachedBatches = cfg.maxCachedBatches ?? 128;
    this.chain = cfg.chainId === 56 ? bsc : bscTestnet;
    this.account = privateKeyToAccount(cfg.privateKey);
    this.market = cfg.marketAddress;
    this.payout = cfg.payoutAddress ?? this.account.address;
    this.relayerUrl = cfg.relayerUrl.replace(/\/$/, "");
    this.kmsVerifierAddress =
      cfg.kmsVerifierAddress ?? (cfg.chainId === 97 ? DEFAULT_KMS_VERIFIER_CHAIN_97 : undefined);
    this.minGasPriceWei =
      cfg.minGasPriceWei ?? (cfg.chainId === 97 ? DEFAULT_MIN_GAS_PRICE_CHAIN_97 : 0n);
    this.publicClient = createPublicClient({
      chain: this.chain,
      transport: http(cfg.rpcUrl, { timeout: rpcTimeoutMs, retryCount: 2 }),
    });
    this.walletClient = createWalletClient({
      account: this.account,
      chain: this.chain,
      transport: http(cfg.rpcUrl, { timeout: rpcTimeoutMs, retryCount: 1 }),
    });
  }

  evictBatchCache(batchId: bigint): void {
    this.ordersByBatch.delete(batchId);
  }

  private enforceCacheBound(): void {
    while (this.ordersByBatch.size > this.maxCachedBatches) {
      const oldestKey = this.ordersByBatch.keys().next().value;
      if (oldestKey === undefined) break;
      this.ordersByBatch.delete(oldestKey);
    }
  }

  async getNow(): Promise<bigint> {
    const block = await this.publicClient.getBlock();
    return block.timestamp;
  }

  async getCurrentBatch(): Promise<bigint> {
    return this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "current",
    });
  }

  async getDeadline(): Promise<bigint> {
    return this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "deadline",
    });
  }

  async getBatchCounts(batchId: bigint): Promise<BatchCounts> {
    const [bids, asks] = await this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "counts",
      args: [batchId],
    });
    return { bids: Number(bids), asks: Number(asks) };
  }

  async getBatchInfo(batchId: bigint): Promise<BatchInfo> {
    const [state, closeAt, source, ladderId, phase, cursor] = await this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "info",
      args: [batchId],
    });
    return {
      state: state as BatchState,
      closeAt,
      source,
      ladderId,
      phase,
      cursor,
    };
  }

  async getBatchResult(batchId: bigint): Promise<BatchResult> {
    const r = await this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "result",
      args: [batchId],
    });
    return {
      ok: r.ok,
      k: r.k,
      volume: r.volume,
      buyersRationed: r.buyersRationed,
      priority: r.priority,
      level: r.level,
    };
  }

  async getBatchHandles(batchId: bigint): Promise<`0x${string}`[]> {
    const hs = await this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "handles",
      args: [batchId],
    });
    return [...hs];
  }

  /**
   * Batched multicall order indexer with bounded LRU cache (RT-06).
   */
  async getUnclaimedOrders(batchId: bigint): Promise<OrderSummary[]> {
    const total = await this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "nOrders",
    });

    while (this.lastScannedOrderId < total) {
      const end =
        total - this.lastScannedOrderId > BigInt(MULTICALL_CHUNK_SIZE)
          ? this.lastScannedOrderId + BigInt(MULTICALL_CHUNK_SIZE)
          : total;
      const ids: bigint[] = [];
      for (let id = this.lastScannedOrderId; id < end; id++) ids.push(id);

      const results = await this.publicClient.multicall({
        allowFailure: false,
        contracts: ids.map((id) => ({
          address: this.market,
          abi: TWO_SIDED_MARKET_ABI,
          functionName: "receipt" as const,
          args: [id] as const,
        })),
      });

      for (let i = 0; i < ids.length; i++) {
        const r = results[i];
        if (!r.claimed) {
          const list = this.ordersByBatch.get(r.batch) ?? [];
          list.push({ id: ids[i], batch: r.batch, buy: r.buy, claimed: false });
          this.ordersByBatch.set(r.batch, list);
        }
      }
      this.lastScannedOrderId = end;
      this.enforceCacheBound();
    }

    const candidates = this.ordersByBatch.get(batchId) ?? [];
    if (candidates.length === 0) return [];

    // Refresh claimed status in batched multicall chunks instead of sequential RPC loops
    const stillUnclaimed: OrderSummary[] = [];
    for (let offset = 0; offset < candidates.length; offset += MULTICALL_CHUNK_SIZE) {
      const slice = candidates.slice(offset, offset + MULTICALL_CHUNK_SIZE);
      const latest = await this.publicClient.multicall({
        allowFailure: false,
        contracts: slice.map((o) => ({
          address: this.market,
          abi: TWO_SIDED_MARKET_ABI,
          functionName: "receipt" as const,
          args: [o.id] as const,
        })),
      });
      for (let i = 0; i < slice.length; i++) {
        slice[i].claimed = latest[i].claimed;
        if (!slice[i].claimed) stillUnclaimed.push(slice[i]);
      }
    }

    if (stillUnclaimed.length === 0) {
      this.ordersByBatch.delete(batchId);
    } else {
      this.ordersByBatch.set(batchId, stillUnclaimed);
    }
    return stillUnclaimed;
  }

  async getKeeperCredits(): Promise<bigint> {
    return this.publicClient.readContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "credits",
      args: [this.account.address],
    });
  }

  async getKeeperBalanceWei(): Promise<bigint> {
    return this.publicClient.getBalance({ address: this.account.address });
  }

  private async resolveKmsExtraData(): Promise<{ requestExtraData: Hex; proofExtraData: Hex }> {
    if (!this.kmsVerifierAddress) {
      return encodeKmsExtraDataV1(0n);
    }
    const now = Date.now();
    if (this.cachedKmsContext && now - this.cachedKmsContext.fetchedAt < KMS_CONTEXT_TTL_MS) {
      return encodeKmsExtraDataV1(this.cachedKmsContext.id);
    }
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const id = await this.publicClient.readContract({
          address: this.kmsVerifierAddress,
          abi: KMS_VERIFIER_ABI,
          functionName: "getCurrentKmsContextId",
        });
        this.cachedKmsContext = { id, fetchedAt: Date.now() };
        return encodeKmsExtraDataV1(id);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    // Keep last known good context if RPC briefly fails; never silently downgrade to contextId=0.
    if (this.cachedKmsContext) {
      return encodeKmsExtraDataV1(this.cachedKmsContext.id);
    }
    throw new Error(
      `Failed to read KMSVerifier.getCurrentKmsContextId() after 3 attempts: ${
        lastErr instanceof Error ? lastErr.message : String(lastErr)
      }`,
    );
  }

  async publicDecrypt(handles: `0x${string}`[]): Promise<DecryptionBundle> {
    const { requestExtraData, proofExtraData } = await this.resolveKmsExtraData();
    return fetchRelayerV2PublicDecrypt({
      relayerUrl: this.relayerUrl,
      handles,
      requestExtraData,
      proofExtraData,
      timeoutMs: this.relayerTimeoutMs,
    });
  }

  private async sendTx(
    functionName: "roll" | "clearStep" | "settle" | "abort" | "claim" | "claimRefund" | "withdraw",
    args: readonly unknown[],
  ): Promise<string> {
    let gasPrice: bigint | undefined;
    if (this.minGasPriceWei > 0n) {
      try {
        const netGasPrice = await this.publicClient.getGasPrice();
        gasPrice = netGasPrice > this.minGasPriceWei ? netGasPrice : this.minGasPriceWei;
      } catch {
        gasPrice = this.minGasPriceWei;
      }
    }
    let gas: bigint | undefined;
    try {
      const est = await this.publicClient.estimateContractGas({
        address: this.market,
        abi: TWO_SIDED_MARKET_ABI,
        functionName,
        args: args as never,
        account: this.account,
      });
      gas = (est * 125n) / 100n + 150_000n;
    } catch {
      // Let viem estimate if pre-estimation throws
    }
    const hash = await this.walletClient.writeContract({
      address: this.market,
      abi: TWO_SIDED_MARKET_ABI,
      functionName,
      args: args as never,
      chain: this.chain,
      account: this.account,
      ...(gas !== undefined ? { gas } : {}),
      ...(gasPrice !== undefined ? { gasPrice } : {}),
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({
      hash,
      timeout: this.receiptTimeoutMs,
    });
    if (receipt.status !== "success") {
      throw new Error(`Transaction ${functionName} reverted on-chain (tx=${hash})`);
    }
    return hash;
  }

  roll(): Promise<string> {
    return this.sendTx("roll", []);
  }

  clearStep(batchId: bigint): Promise<string> {
    return this.sendTx("clearStep", [batchId]);
  }

  settle(batchId: bigint, cleartexts: `0x${string}`, proof: `0x${string}`): Promise<string> {
    return this.sendTx("settle", [batchId, cleartexts, proof]);
  }

  abort(batchId: bigint): Promise<string> {
    return this.sendTx("abort", [batchId]);
  }

  claim(orderIds: bigint[]): Promise<string> {
    return this.sendTx("claim", [orderIds]);
  }

  claimRefund(orderId: bigint): Promise<string> {
    return this.sendTx("claimRefund", [orderId]);
  }

  withdraw(): Promise<string> {
    return this.sendTx("withdraw", [this.payout]);
  }
}
