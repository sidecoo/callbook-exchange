import { decodeAbiParameters, type Address, type Hex } from "viem";
import { CHAIN_97_ADDRESSES, PROTOCOL_CONSTANTS } from "../contracts/abi";
import { getActiveEip1193Provider, getActiveWalletClient, getPublicTestnetClient } from "./wallet";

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
  publicDecrypt(handles: readonly Hex[]): Promise<{
    cleartexts: Hex;
    proof: Hex;
    decryptMs: number;
    decoded?: DecodedBatchTuple;
  }>;
  userDecryptHandles(
    pairs: readonly { encryptedValue: Hex; contractAddress: Address }[],
  ): Promise<{
    values: Record<string, bigint | boolean | null>;
    decryptMs: number;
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
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.drpc.org",
  "https://rpc.sepolia.org",
] as const;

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

/**
 * Zero-wallet, lightweight live KMS public-decryption verifier.
 * Skips the ~4.6 MB FHE encryption key download because decryptPublicValues() only
 * needs public RPC + Zama Relayer v2 KMS signatures (no wallet, no encryption CRS).
 */
export async function verifyBatchPublicDecrypt(
  handles: readonly Hex[],
  options?: { rpcUrl?: string; relayerUrl?: string },
): Promise<{
  cleartexts: Hex;
  proof: Hex;
  decoded: DecodedBatchTuple;
  decryptMs: number;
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

  const rpcUrl = options?.rpcUrl ?? CHAIN_97_ADDRESSES.FALLBACK_RPC_URL;
  const relayerUrl = options?.relayerUrl?.trim() || bscTestnetFhe.relayerUrl;
  const fheChain = { ...bscTestnetFhe, network: rpcUrl, relayerUrl };
  const publicClient = getPublicTestnetClient(rpcUrl);

  const sdk = new ZamaSDK(
    createConfig({
      chains: [fheChain],
      provider: new ViemProvider({ publicClient }),
      relayers: { [fheChain.id]: web({ timeout: 60_000 }) },
    }),
  );

  try {
    const res = await sdk.decryption.decryptPublicValues([...handles], { timeout: 60_000 });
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
}): Promise<BrowserFheSession> {
  const startedAt = performance.now();
  const rpcUrl = options?.rpcUrl ?? CHAIN_97_ADDRESSES.FALLBACK_RPC_URL;
  const signerAddress = options?.walletAddress ?? null;

  const [
    { createConfig, ZamaSDK },
    { bscTestnet: bscTestnetFhe },
    { createConfig: createViemConfig, ViemProvider },
    { web },
  ] = await Promise.all([
    import("@zama-fhe/sdk"),
    import("@zama-fhe/sdk/chains"),
    import("@zama-fhe/sdk/viem"),
    import("@zama-fhe/sdk/web"),
  ]);

  const relayerUrl = options?.relayerUrl?.trim() || bscTestnetFhe.relayerUrl;
  const publicClient = getPublicTestnetClient(rpcUrl);

  const buildSdkInstance = (sepoliaRpc: string, cachedKeyBytes?: unknown) => {
    const baseKeyVerif = (bscTestnetFhe as unknown as {
      keyVerification?: { chain?: Record<string, unknown> };
    }).keyVerification;
    const fheChain = {
      ...bscTestnetFhe,
      network: rpcUrl,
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

  // Attempt 1: cached key bytes (if present) across Sepolia RPC failover list
  const attempts: Array<{ useCache: boolean; sepoliaRpc: string }> = [];
  if (hasValidCache) {
    attempts.push({ useCache: true, sepoliaRpc: SEPOLIA_KEY_VERIFICATION_RPCS[0] });
  }
  for (const sepoliaRpc of SEPOLIA_KEY_VERIFICATION_RPCS) {
    attempts.push({ useCache: false, sepoliaRpc });
  }

  for (const attempt of attempts) {
    const candidate = buildSdkInstance(attempt.sepoliaRpc, attempt.useCache ? cached?.keyBytes : undefined);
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
    async publicDecrypt(handles) {
      if (handles.length === 0) {
        throw new Error("No public decryption handles found for this batch.");
      }
      const t0 = performance.now();
      const res = await activeSdk.decryption.decryptPublicValues([...handles], { timeout: 60_000 });
      const decryptMs = Math.round(performance.now() - t0);
      if (!NON_EMPTY_HEX_RE.test(res.abiEncodedClearValues) || !NON_EMPTY_HEX_RE.test(res.decryptionProof)) {
        throw new Error("Zama relayer returned incomplete public decryption proof.");
      }
      return {
        cleartexts: res.abiEncodedClearValues,
        proof: res.decryptionProof,
        decryptMs,
        decoded: decodeClearedBatchTuple(res.abiEncodedClearValues),
      };
    },
    async userDecryptHandles(pairs) {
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
        return { values, decryptMs: 0 };
      }
      const t0 = performance.now();
      const clearMap = await activeSdk.decryption.decryptValues(nonZeroPairs, { timeout: 60_000 });
      const decryptMs = Math.round(performance.now() - t0);
      for (const p of nonZeroPairs) {
        values[p.encryptedValue] = unwrapClearValue(clearMap[p.encryptedValue]);
      }
      return { values, decryptMs };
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
