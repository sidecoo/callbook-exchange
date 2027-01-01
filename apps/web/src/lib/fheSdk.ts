import { createWalletClient, decodeAbiParameters, fallback, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { CHAIN_97_RPC_ROTATION, PROTOCOL_CONSTANTS } from "../contracts/abi";
import {
  getActiveEip1193Provider,
  getActiveWalletClient,
  getPublicTestnetClient,
  selectHealthyBscTestnetRpc,
} from "./wallet";

export type LiveFheSdkStatus = "unloaded" | "loading" | "ready" | "error";

export const ZERO_HANDLE: Hex =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export interface DecodedBatchTuple {
  ok: boolean;
  k: number;
  volume: number;
  buyersRationed: boolean;
  priority: number;
  level: number;
}

export interface DecryptRetryProgress {
  attempt: number;
  retryNumber: number;
  maxRetries: number;
  elapsedMs: number;
  elapsedSec: number;
  nextDelayMs: number;
  reason: string;
  message: string;
}

export interface DecryptRetryOptions {
  onProgress?: (progress: DecryptRetryProgress) => void;
  maxTotalMs?: number;
  perAttemptTimeoutMs?: number;
  backoffMs?: readonly number[];
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

export const DEFAULT_DECRYPT_MAX_TOTAL_MS = 360_000; // 6 minutes total budget
export const DEFAULT_DECRYPT_ATTEMPT_TIMEOUT_MS = 45_000;
export const DEFAULT_DECRYPT_BACKOFF_MS: readonly number[] = [
  5_000,
  10_000,
  15_000,
  25_000,
  35_000,
  45_000,
];

export interface BrowserFheSession {
  sdkVersion: string;
  chainId: number;
  relayerUrl: string;
  signerAddress: Address | null;
  initMs: number;
  usedCachedKey: boolean;
  encryptOrder(params: {
    marketAddress: Address;
    traderAddress: Address;
    lots: number;
    limitLevel: number;
  }): Promise<{
    encryptedQuantity: Hex;
    encryptedLimit: Hex;
    inputProof: Hex;
    encryptMs: number;
  }>;
  publicDecrypt(
    handles: readonly Hex[],
    options?: DecryptRetryOptions,
  ): Promise<{
    cleartexts: Hex;
    proof: Hex;
    decryptMs: number;
    attempts: number;
    decoded?: DecodedBatchTuple;
  }>;
  userDecryptHandles(
    pairs: readonly { encryptedValue: Hex; contractAddress: Address }[],
    options?: DecryptRetryOptions,
  ): Promise<{
    values: Record<string, bigint | boolean | null>;
    decryptMs: number;
    attempts: number;
  }>;
  clearPermits(): Promise<void>;
  dispose(): void;
}

const BYTES32_HEX_RE = /^0x[0-9a-fA-F]{64}$/;
const NON_EMPTY_HEX_RE = /^0x[0-9a-fA-F]{2,}$/;
const KEY_CACHE_DB = "callbook-fhe-key-cache";
const KEY_CACHE_KEY = "bsc97-fhe-key-v1";
const KEY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const SEPOLIA_KEY_VERIFICATION_RPCS = [
  "https://sepolia.drpc.org",
  "https://ethereum-sepolia-rpc.publicnode.com",
] as const;

async function selectHealthySepoliaRpcs(fetchImpl: typeof fetch = globalThis.fetch): Promise<string[]> {
  for (let i = 0; i < SEPOLIA_KEY_VERIFICATION_RPCS.length; i += 1) {
    const url = SEPOLIA_KEY_VERIFICATION_RPCS[i];
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) continue;
      const parsed = JSON.parse(await res.text()) as { result?: unknown; error?: unknown };
      if (parsed && !parsed.error && typeof parsed.result === "string" && parsed.result.toLowerCase() === "0xaa36a7") {
        // Put the first verified CORS-safe Sepolia RPC first; keep remaining endpoints as fallback without probing them unnecessarily
        return [url, ...SEPOLIA_KEY_VERIFICATION_RPCS.filter((u) => u !== url)];
      }
    } catch {
      // Rotate to next endpoint
    }
  }
  return [...SEPOLIA_KEY_VERIFICATION_RPCS];
}

interface CachedKeyEntry {
  savedAt: number;
  relayerUrl: string;
  keyBytes: unknown;
}

function openKeyCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(KEY_CACHE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) {
        req.result.createObjectStore("kv");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetKey(): Promise<CachedKeyEntry | null> {
  try {
    const db = await openKeyCacheDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction("kv", "readonly").objectStore("kv").get(KEY_CACHE_KEY);
      req.onsuccess = () => resolve((req.result as CachedKeyEntry | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSetKey(entry: CachedKeyEntry): Promise<void> {
  try {
    const db = await openKeyCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(entry, KEY_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Cache is best-effort only.
  }
}

async function idbClearKey(): Promise<void> {
  try {
    const db = await openKeyCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete(KEY_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore cache clear failure.
  }
}

export function decodeClearedBatchTuple(abiEncodedClearValues: Hex): DecodedBatchTuple | undefined {
  try {
    const [ok, k, volume, buyersRationed, priority, level] = decodeAbiParameters(
      [
        { type: "bool" },
        { type: "uint8" },
        { type: "uint64" },
        { type: "bool" },
        { type: "uint64" },
        { type: "uint64" },
      ],
      abiEncodedClearValues,
    );
    return {
      ok,
      k: Number(k),
      volume: Number(volume),
      buyersRationed,
      priority: Number(priority),
      level: Number(level),
    };
  } catch {
    return undefined;
  }
}

function unwrapClearValue(raw: unknown): bigint | boolean | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean" || typeof raw === "bigint") return raw;
  if (typeof raw === "number") return BigInt(raw);
  if (typeof raw === "string") return BigInt(raw);
  if (typeof raw === "object" && "value" in raw) {
    return unwrapClearValue((raw as { value: unknown }).value);
  }
  return null;
}

function collectErrorSignals(err: unknown): {
  text: string;
  statuses: number[];
  codes: Array<string | number>;
} {
  const parts: string[] = [];
  const statuses: number[] = [];
  const codes: Array<string | number> = [];
  const seen = new Set<unknown>();
  let cur: unknown = err;

  while (cur !== null && cur !== undefined && !seen.has(cur) && seen.size < 8) {
    seen.add(cur);
    if (typeof cur === "string") {
      parts.push(cur);
      break;
    }
    if (typeof cur !== "object") {
      parts.push(String(cur));
      break;
    }
    const obj = cur as Record<string, unknown>;
    if (typeof obj.name === "string") parts.push(obj.name);
    if (typeof obj.message === "string") parts.push(obj.message);
    if (typeof obj.shortMessage === "string") parts.push(obj.shortMessage);
    if (typeof obj.details === "string") parts.push(obj.details);
    if (typeof obj.status === "number") statuses.push(obj.status);
    if (typeof obj.statusCode === "number") statuses.push(obj.statusCode);
    if (typeof obj.code === "number" || typeof obj.code === "string") codes.push(obj.code);
    const resp = obj.response as Record<string, unknown> | undefined;
    if (resp && typeof resp.status === "number") statuses.push(resp.status);
    cur = obj.cause;
  }

  return { text: parts.join(" | "), statuses, codes };
}

const NON_RETRYABLE_STATUS_SET = new Set([400, 401, 403, 422]);
const NON_RETRYABLE_CODE_SET = new Set<string | number>([4001, "4001", "ACTION_REJECTED", "ERR_UNAUTHORIZED", "ERR_FORBIDDEN"]);
const NON_RETRYABLE_MSG_RE =
  /not\s*entitled|notentitled|persistallowed|acl\b|unauthorized|forbidden|permission\s*denied|access\s*denied|not\s*allowed|user\s*rejected|user\s*denied|rejected\s*the\s*request|cancelled\s*by\s*user|canceled\s*by\s*user|invalid\s*(permit|signature|handle|address|ciphertext|argument)|malformed|bad\s*request|\bhttp\s*(400|401|403)\b|\bstatus\s*(400|401|403)\b|\b(401|403)\s*(unauthorized|forbidden)\b/i;

const TRANSIENT_STATUS_SET = new Set([404, 408, 425, 429, 500, 502, 503, 504]);
const TRANSIENT_MSG_RE =
  /timeout|timed\s*out|etimedout|econnreset|econnrefused|coprocessor|gateway|relayer|not\s*ready|not\s*found|pending|syncing|in\s*progress|processing|temporarily\s*unavailable|service\s*unavailable|bad\s*gateway|rate\s*limit|too\s*many\s*requests|failed\s*to\s*fetch|network\s*error|fetch\s*failed|\b(404|408|425|429|500|502|503|504)\b/i;

/**
 * Classifies errors that MUST fail fast immediately without ever retrying
 * (ACL/permission/entitlement failures, 401/403 authorization errors, user wallet rejections,
 * malformed inputs, or explicit caller aborts).
 */
export function isNonRetryableDecryptError(err: unknown): boolean {
  const { text, statuses, codes } = collectErrorSignals(err);
  if (statuses.some((s) => NON_RETRYABLE_STATUS_SET.has(s))) return true;
  if (codes.some((c) => NON_RETRYABLE_CODE_SET.has(c))) return true;
  return NON_RETRYABLE_MSG_RE.test(text);
}

/**
 * Classifies transient Zama testnet coprocessor / gateway lag errors eligible for bounded retry.
 */
export function isTransientDecryptError(err: unknown): boolean {
  if (isNonRetryableDecryptError(err)) return false;
  const { text, statuses } = collectErrorSignals(err);
  if (statuses.some((s) => TRANSIENT_STATUS_SET.has(s))) return true;
  return TRANSIENT_MSG_RE.test(text);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Decryption cancelled."));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new Error("Decryption cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function runWithAttemptTimeout<T>(
  operation: (timeoutMs: number) => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    throw new Error("Decryption cancelled.");
  }
  return await new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new Error("Decryption cancelled.")));
    const timer = globalThis.setTimeout(() => {
      finish(() =>
        reject(new Error(`Zama testnet coprocessor request timed out after ${Math.round(timeoutMs / 1000)}s.`)),
      );
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });

    operation(timeoutMs).then(
      (val) => finish(() => resolve(val)),
      (err) => finish(() => reject(err)),
    );
  });
}

/**
 * Executes a Zama KMS/relayer decrypt call with bounded progressive backoff up to 6 minutes total.
 * - Immediately fails fast on ACL/permission/NotEntitled/401/403/user-rejection errors (zero retries).
 * - Retries transient coprocessor lag, 404/425/503/504 gateway responses, and attempt timeouts.
 * - Emits plain-language progress callbacks so the UI can explain testnet coprocessor lag cleanly.
 */
export async function runDecryptWithRetry<T>(
  operation: (attemptTimeoutMs: number) => Promise<T>,
  options?: DecryptRetryOptions,
): Promise<{ result: T; attempts: number; elapsedMs: number }> {
  const maxTotalMs = options?.maxTotalMs ?? DEFAULT_DECRYPT_MAX_TOTAL_MS;
  const perAttemptTimeoutMs = options?.perAttemptTimeoutMs ?? DEFAULT_DECRYPT_ATTEMPT_TIMEOUT_MS;
  const backoffSchedule = options?.backoffMs ?? DEFAULT_DECRYPT_BACKOFF_MS;
  const maxRetries = backoffSchedule.length;
  const sleepFn = options?.sleep ?? defaultSleep;
  const signal = options?.signal;
  const startedAt = performance.now();

  let attempt = 0;
  let lastError: unknown = null;

  while (attempt <= maxRetries) {
    if (signal?.aborted) {
      throw new Error("Decryption cancelled.");
    }
    const elapsedBefore = Math.round(performance.now() - startedAt);
    const remainingForAttempt = maxTotalMs - elapsedBefore;
    if (attempt > 0 && remainingForAttempt <= 0) {
      break;
    }
    const attemptTimeout = Math.max(1_000, Math.min(perAttemptTimeoutMs, remainingForAttempt));
    attempt += 1;

    try {
      const result = await runWithAttemptTimeout(operation, attemptTimeout, signal);
      return {
        result,
        attempts: attempt,
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    } catch (err) {
      lastError = err;
      if (signal?.aborted || isNonRetryableDecryptError(err) || !isTransientDecryptError(err)) {
        throw err;
      }

      const retryNumber = attempt; // 1..maxRetries
      const elapsedMs = Math.round(performance.now() - startedAt);
      const remainingMs = maxTotalMs - elapsedMs;
      if (retryNumber > maxRetries || remainingMs <= 1_000) {
        break;
      }

      const rawDelay = backoffSchedule[retryNumber - 1] ?? backoffSchedule[backoffSchedule.length - 1];
      const nextDelayMs = Math.min(rawDelay, Math.max(0, remainingMs - 1_000));
      const elapsedSec = Math.round(elapsedMs / 1000);
      const reason = err instanceof Error ? err.message : "Transient coprocessor lag";
      const message = `Waiting for Zama testnet coprocessor... retry ${retryNumber}/${maxRetries}, elapsed ${elapsedSec}s`;

      options?.onProgress?.({
        attempt,
        retryNumber,
        maxRetries,
        elapsedMs,
        elapsedSec,
        nextDelayMs,
        reason,
        message,
      });

      if (nextDelayMs > 0) {
        await sleepFn(nextDelayMs, signal);
      }
    }
  }

  const totalElapsedSec = Math.round((performance.now() - startedAt) / 1000);
  const detail = lastError instanceof Error ? lastError.message : "Zama testnet coprocessor did not respond in time";
  throw new Error(
    `Zama testnet coprocessor timed out after ${attempt} attempt(s) (${totalElapsedSec}s elapsed): ${detail}`,
  );
}

/**
 * Zero-wallet, lightweight live KMS public-decryption verifier.
 * Skips the ~4.6 MB FHE encryption key download because decryptPublicValues() only
 * needs public RPC + Zama Relayer v2 KMS signatures (no wallet, no encryption CRS).
 */
export async function verifyBatchPublicDecrypt(
  handles: readonly Hex[],
  options?: { rpcUrl?: string; relayerUrl?: string } & DecryptRetryOptions,
): Promise<{
  cleartexts: Hex;
  proof: Hex;
  decoded: DecodedBatchTuple;
  decryptMs: number;
  attempts: number;
}> {
  if (handles.length !== 6) {
    throw new Error(`Expected 6 published batch handles, received ${handles.length}.`);
  }
  const t0 = performance.now();
  const [{ createConfig, ZamaSDK }, { bscTestnet: bscTestnetFhe }, { ViemProvider }, { web }] =
    await Promise.all([
      import("@zama-fhe/sdk"),
      import("@zama-fhe/sdk/chains"),
      import("@zama-fhe/sdk/viem"),
      import("@zama-fhe/sdk/web"),
    ]);

  const rpcUrl = await selectHealthyBscTestnetRpc(options?.rpcUrl);
  const relayerUrl = options?.relayerUrl?.trim() || bscTestnetFhe.relayerUrl;
  const fheChain = { ...bscTestnetFhe, network: rpcUrl, relayerUrl };
  const publicClient = getPublicTestnetClient(rpcUrl);
  const attemptTimeout = options?.perAttemptTimeoutMs ?? DEFAULT_DECRYPT_ATTEMPT_TIMEOUT_MS;

  const sdk = new ZamaSDK(
    createConfig({
      chains: [fheChain],
      provider: new ViemProvider({ publicClient }),
      relayers: { [fheChain.id]: web({ timeout: Math.max(attemptTimeout, 60_000) }) },
    }),
  );

  try {
    const { result: res, attempts } = await runDecryptWithRetry(
      (timeoutMs) => sdk.decryption.decryptPublicValues([...handles], { timeout: timeoutMs }),
      options,
    );
    const decryptMs = Math.round(performance.now() - t0);
    if (!NON_EMPTY_HEX_RE.test(res.abiEncodedClearValues) || !NON_EMPTY_HEX_RE.test(res.decryptionProof)) {
      throw new Error("Zama relayer returned incomplete public decryption proof.");
    }
    const decoded = decodeClearedBatchTuple(res.abiEncodedClearValues);
    if (!decoded) {
      throw new Error("Failed to ABI-decode 6-field batch clearing tuple from KMS cleartexts.");
    }
    return {
      cleartexts: res.abiEncodedClearValues,
      proof: res.decryptionProof,
      decoded,
      decryptMs,
      attempts,
    };
  } finally {
    sdk.dispose();
  }
}

/**
 * Lazily initializes the official `@zama-fhe/sdk` v3.9.2 browser transport on BSC Testnet (chain 97).
 * - Persists the ~4.6 MB FHE public key & CRS in IndexedDB (24h TTL) and evicts/retries on verification error.
 * - Fails over across multiple Sepolia RPC endpoints for on-chain KMSGeneration key verification.
 * - Uses 1-day permit & transport keypair TTL (not 30-day default) and exposes `clearPermits()`.
 * - Never fakes readiness and never produces mock handles or empty `0x` proofs.
 */
export async function initializeBrowserZamaSdk(options?: {
  rpcUrl?: string;
  relayerUrl?: string;
  offloadWorkerUrl?: string;
  walletAddress?: Address | null;
  guestPrivateKey?: Hex | null;
}): Promise<BrowserFheSession> {
  const startedAt = performance.now();
  const primaryRpcUrl = await selectHealthyBscTestnetRpc(options?.rpcUrl);
  const bscRpcCandidates = Array.from(
    new Set([primaryRpcUrl, options?.rpcUrl, ...CHAIN_97_RPC_ROTATION].filter((u): u is string => Boolean(u))),
  );
  const guestAccount = options?.guestPrivateKey ? privateKeyToAccount(options.guestPrivateKey) : null;
  const signerAddress = guestAccount?.address ?? options?.walletAddress ?? null;

  const [
    { createConfig, ZamaSDK },
    { bscTestnet: bscTestnetFhe },
    { createConfig: createViemConfig, ViemProvider },
    { web },
    sepoliaRpcs,
  ] = await Promise.all([
    import("@zama-fhe/sdk"),
    import("@zama-fhe/sdk/chains"),
    import("@zama-fhe/sdk/viem"),
    import("@zama-fhe/sdk/web"),
    selectHealthySepoliaRpcs(),
  ]);

  const relayerUrl = options?.relayerUrl?.trim() || bscTestnetFhe.relayerUrl;

  const buildSdkInstance = (bscRpc: string, sepoliaRpc: string, cachedKeyBytes?: unknown) => {
    const publicClient = getPublicTestnetClient(bscRpc);
    const baseKeyVerif = (bscTestnetFhe as unknown as {
      keyVerification?: { chain?: Record<string, unknown> };
    }).keyVerification;
    const fheChain = {
      ...bscTestnetFhe,
      network: bscRpc,
      relayerUrl,
      ...(baseKeyVerif?.chain
        ? {
            keyVerification: {
              ...baseKeyVerif,
              chain: {
                ...baseKeyVerif.chain,
                network: sepoliaRpc,
              },
            },
          }
        : {}),
    };

    const relayerCfg = web({
      offloadEncrypt: "auto",
      offloadWorker: options?.offloadWorkerUrl ?? "/encrypt.worker.js",
      timeout: 120_000,
      ...(cachedKeyBytes ? { fheEncryptionKey: cachedKeyBytes as never } : {}),
    });

    if (guestAccount) {
      const walletClient = createWalletClient({
        account: guestAccount,
        chain: bscTestnet,
        transport: fallback(bscRpcCandidates.map((u) => http(u, { timeout: 12_000, retryCount: 1 }))),
      });
      return new ZamaSDK(
        createViemConfig({
          chains: [fheChain as typeof bscTestnetFhe],
          publicClient,
          walletClient,
          permitTTL: 1,
          transportKeyPairTTL: 86_400,
          relayers: { [fheChain.id]: relayerCfg },
        }),
      );
    }

    if (signerAddress) {
      const walletClient = getActiveWalletClient(signerAddress);
      const ethereum = getActiveEip1193Provider();
      return new ZamaSDK(
        createViemConfig({
          chains: [fheChain as typeof bscTestnetFhe],
          publicClient,
          walletClient,
          ...(ethereum ? { ethereum: ethereum as never } : {}),
          permitTTL: 1,
          transportKeyPairTTL: 86_400,
          clearCredentialsOnWalletChange: true,
          relayers: { [fheChain.id]: relayerCfg },
        }),
      );
    }

    return new ZamaSDK(
      createConfig({
        chains: [fheChain as typeof bscTestnetFhe],
        provider: new ViemProvider({ publicClient }),
        permitTTL: 1,
        transportKeyPairTTL: 86_400,
        relayers: { [fheChain.id]: relayerCfg },
      }),
    );
  };

  const cached = await idbGetKey();
  const hasValidCache =
    cached !== null &&
    cached.relayerUrl === relayerUrl &&
    Date.now() - cached.savedAt < KEY_CACHE_TTL_MS;

  let sdk: InstanceType<typeof ZamaSDK> | null = null;
  let usedCachedKey = false;
  let lastError: unknown = null;

  // Attempt rotation: cached key first on healthy primary RPC, then rotate BSC + Sepolia RPCs
  const attempts: Array<{ useCache: boolean; bscRpc: string; sepoliaRpc: string }> = [];
  if (hasValidCache) {
    attempts.push({ useCache: true, bscRpc: bscRpcCandidates[0], sepoliaRpc: sepoliaRpcs[0] });
  }
  const maxPairs = Math.max(bscRpcCandidates.length, sepoliaRpcs.length);
  for (let i = 0; i < maxPairs; i += 1) {
    attempts.push({
      useCache: false,
      bscRpc: bscRpcCandidates[i % bscRpcCandidates.length],
      sepoliaRpc: sepoliaRpcs[i % sepoliaRpcs.length],
    });
  }

  for (const attempt of attempts) {
    const candidate = buildSdkInstance(
      attempt.bscRpc,
      attempt.sepoliaRpc,
      attempt.useCache ? cached?.keyBytes : undefined,
    );
    try {
      const keyBytes = await Promise.race([
        candidate.relayer.fetchFheEncryptionKeyBytes(),
        new Promise<never>((_, reject) =>
          window.setTimeout(
            () => reject(new Error("Timed out after 60s fetching/verifying Zama FHE key for chain 97.")),
            60_000,
          ),
        ),
      ]);
      sdk = candidate;
      usedCachedKey = attempt.useCache;
      if (!attempt.useCache && keyBytes) {
        void idbSetKey({ savedAt: Date.now(), relayerUrl, keyBytes });
      }
      break;
    } catch (err) {
      lastError = err;
      candidate.dispose();
      if (attempt.useCache) {
        // Explicit eviction required because SDK never falls back when caller supplies fheEncryptionKey.
        await idbClearKey();
      }
    }
  }

  if (!sdk) {
    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to initialize @zama-fhe/sdk on BSC Testnet (chain 97).");
  }

  const activeSdk = sdk;
  const initMs = Math.round(performance.now() - startedAt);

  return {
    sdkVersion: "@zama-fhe/sdk@3.9.2",
    chainId: PROTOCOL_CONSTANTS.CHAIN_ID_TESTNET,
    relayerUrl,
    signerAddress,
    initMs,
    usedCachedKey,
    async encryptOrder({ marketAddress, traderAddress, lots, limitLevel }) {
      if (!Number.isInteger(lots) || lots < 1 || BigInt(lots) > PROTOCOL_CONSTANTS.MAX_Q) {
        throw new Error(`Invalid order quantity (${lots}): expected integer in [1, ${PROTOCOL_CONSTANTS.MAX_Q}].`);
      }
      if (!Number.isInteger(limitLevel) || limitLevel < 0 || limitLevel > 255) {
        throw new Error(`Invalid limit price level (${limitLevel}): expected integer in [0, 255].`);
      }
      const t0 = performance.now();
      const result = await activeSdk.encrypt(
        {
          values: [
            { type: "euint64", value: BigInt(lots) },
            { type: "euint8", value: BigInt(limitLevel) },
          ],
          contractAddress: marketAddress,
          userAddress: traderAddress,
        },
        { timeout: 120_000 },
      );
      const encryptMs = Math.round(performance.now() - t0);

      if (result.encryptedValues.length !== 2) {
        throw new Error(`Expected 2 encrypted handles (q, L), received ${result.encryptedValues.length}.`);
      }
      const [encryptedQuantity, encryptedLimit] = result.encryptedValues;
      if (!BYTES32_HEX_RE.test(encryptedQuantity) || !BYTES32_HEX_RE.test(encryptedLimit)) {
        throw new Error("Zama SDK returned malformed bytes32 ciphertext handles.");
      }
      if (!NON_EMPTY_HEX_RE.test(result.inputProof)) {
        throw new Error("Zama SDK returned an empty or malformed inputProof.");
      }
      return {
        encryptedQuantity,
        encryptedLimit,
        inputProof: result.inputProof,
        encryptMs,
      };
    },
    async publicDecrypt(handles, retryOptions) {
      if (handles.length === 0) {
        throw new Error("No public decryption handles found for this batch.");
      }
      const t0 = performance.now();
      const { result: res, attempts } = await runDecryptWithRetry(
        (timeoutMs) => activeSdk.decryption.decryptPublicValues([...handles], { timeout: timeoutMs }),
        retryOptions,
      );
      const decryptMs = Math.round(performance.now() - t0);
      if (!NON_EMPTY_HEX_RE.test(res.abiEncodedClearValues) || !NON_EMPTY_HEX_RE.test(res.decryptionProof)) {
        throw new Error("Zama relayer returned incomplete public decryption proof.");
      }
      return {
        cleartexts: res.abiEncodedClearValues,
        proof: res.decryptionProof,
        decryptMs,
        attempts,
        decoded: decodeClearedBatchTuple(res.abiEncodedClearValues),
      };
    },
    async userDecryptHandles(pairs, retryOptions) {
      if (!signerAddress) {
        throw new Error("Connect a BSC Testnet wallet and re-initialize @zama-fhe/sdk before user decryption.");
      }
      const values: Record<string, bigint | boolean | null> = {};
      const nonZeroPairs: Array<{ encryptedValue: Hex; contractAddress: Address }> = [];
      for (const p of pairs) {
        if (!p.encryptedValue || p.encryptedValue === ZERO_HANDLE) {
          values[p.encryptedValue] = null;
        } else {
          nonZeroPairs.push({ encryptedValue: p.encryptedValue, contractAddress: p.contractAddress });
        }
      }
      if (nonZeroPairs.length === 0) {
        return { values, decryptMs: 0, attempts: 0 };
      }
      const t0 = performance.now();
      const { result: clearMap, attempts } = await runDecryptWithRetry(
        (timeoutMs) => activeSdk.decryption.decryptValues(nonZeroPairs, { timeout: timeoutMs }),
        retryOptions,
      );
      const decryptMs = Math.round(performance.now() - t0);
      for (const p of nonZeroPairs) {
        values[p.encryptedValue] = unwrapClearValue(clearMap[p.encryptedValue]);
      }
      return { values, decryptMs, attempts };
    },
    async clearPermits() {
      await activeSdk.permits.clear();
      await idbClearKey();
    },
    dispose() {
      activeSdk.dispose();
    },
  };
}
