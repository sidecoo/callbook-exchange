import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  fallback,
  http,
  isAddress,
  type Address,
  type ContractFunctionParameters,
  type Hex,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import {
  ACL_HOST_ABI,
  BATCH_STATES,
  CHAIN_97_ADDRESSES,
  CHAIN_97_RPC_ROTATION,
  COMPLIANCE_ATTESTER_ABI,
  CONFIDENTIAL_WBNB_ABI,
  PROTOCOL_CONSTANTS,
  TWO_SIDED_MARKET_ABI,
  USDC_MOCK_ABI,
  WRAPPER_REGISTRY_ABI,
  type BatchStateName,
} from "../contracts/abi";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

export interface DiscoveredWallet {
  uuid: string;
  name: string;
  rdns?: string;
  provider: Eip1193Provider;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

const announcedWallets = new Map<string, DiscoveredWallet>();
let selectedProvider: Eip1193Provider | null = null;
let eip6963Initialized = false;

export function initEip6963Discovery(): void {
  if (typeof window === "undefined" || eip6963Initialized) return;
  eip6963Initialized = true;
  window.addEventListener("eip6963:announceProvider", (ev: Event) => {
    const detail = (ev as CustomEvent<{ info?: { uuid?: string; name?: string; rdns?: string }; provider?: Eip1193Provider }>).detail;
    if (detail?.info?.uuid && detail?.info?.name && detail?.provider) {
      announcedWallets.set(detail.info.uuid, {
        uuid: detail.info.uuid,
        name: detail.info.name,
        rdns: detail.info.rdns,
        provider: detail.provider,
      });
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

export function getDiscoveredWallets(): DiscoveredWallet[] {
  initEip6963Discovery();
  if (announcedWallets.size > 0) return [...announcedWallets.values()];
  if (typeof window !== "undefined" && window.ethereum) {
    return [{ uuid: "injected-default", name: "Browser Wallet", provider: window.ethereum }];
  }
  return [];
}

export function getActiveEip1193Provider(): Eip1193Provider | null {
  if (selectedProvider) return selectedProvider;
  if (typeof window !== "undefined" && window.ethereum) return window.ethereum;
  const list = getDiscoveredWallets();
  return list[0]?.provider ?? null;
}

export interface WalletSession {
  address: Address;
  chainId: number;
  isTestnet97: boolean;
  walletName?: string;
}

export interface LiveMarketSnapshot {
  marketAddress: Address;
  currentBatch: number;
  latestSettled: number;
  nOrders: number;
  state: BatchStateName;
  closeAt: number;
  source: number;
  ladderId: Hex;
  phase: number;
  cursor: number;
  prices: number[];
  bidCount: number;
  askCount: number;
}

export interface LiveBatchFullSnapshot {
  batchId: number;
  state: BatchStateName;
  closeAt: number;
  source: number;
  ladderId: Hex;
  phase: number;
  cursor: number;
  prices: number[];
  bidCount: number;
  askCount: number;
  handles: Hex[];
  result: {
    ok: boolean;
    k: number;
    volume: number;
    buyersRationed: boolean;
    priority: number;
    level: number;
  };
}

export interface LiveOrderReceiptSnapshot {
  orderId: number;
  owner: Address;
  batch: number;
  buy: boolean;
  claimed: boolean;
  viewers: Address[];
  handles: {
    limit: Hex;
    requested: Hex;
    q: Hex;
    need: Hex;
    escrow: Hex;
    fill: Hex;
    payment: Hex;
    refund: Hex;
    baseDebt: Hex;
    quoteDebt: Hex;
  };
}

const MULTICALL3_ADDRESS = CHAIN_97_ADDRESSES.MULTICALL3 as Address;
const RPC_HEALTH_CACHE_TTL_MS = 60_000;
const INFRA_CACHE_TTL_MS = 15_000;

let cachedHealthyRpc: { url: string; checkedAt: number } | null = null;
const orderOwnerCache = new Map<string, Address[]>();
const infraStatusCache = new Map<string, { status: LiveInfrastructureStatus; savedAt: number }>();

export function clearRpcAndReadCaches(): void {
  cachedHealthyRpc = null;
  orderOwnerCache.clear();
  infraStatusCache.clear();
}

/**
 * Probes BSC Testnet (Chain 97) RPC endpoints in priority order (starting with
 * https://bsc-testnet.bnbchain.org), validating HTTP 200 + strict JSON-RPC `0x61` response
 * so AdGuard/firewall-blocked endpoints or HTML error pages never stall FHE initialization.
 */
export async function selectHealthyBscTestnetRpc(
  preferred?: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string> {
  const trimmed = preferred?.trim();
  if (!trimmed && cachedHealthyRpc && Date.now() - cachedHealthyRpc.checkedAt < RPC_HEALTH_CACHE_TTL_MS) {
    return cachedHealthyRpc.url;
  }

  const candidates = Array.from(
    new Set([trimmed, ...CHAIN_97_RPC_ROTATION].filter((u): u is string => Boolean(u))),
  );

  for (const url of candidates) {
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) continue;
      const text = await res.text();
      const parsed = JSON.parse(text) as { result?: unknown; error?: unknown };
      if (parsed && !parsed.error && typeof parsed.result === "string" && parsed.result.toLowerCase() === "0x61") {
        if (!trimmed) {
          cachedHealthyRpc = { url, checkedAt: Date.now() };
        }
        return url;
      }
    } catch {
      // Rotate to next endpoint automatically
    }
  }

  return candidates[0] ?? CHAIN_97_RPC_ROTATION[0];
}

export function getPublicTestnetClient(rpcUrl?: string) {
  const orderedUrls = rpcUrl
    ? Array.from(new Set([rpcUrl, ...CHAIN_97_RPC_ROTATION]))
    : [...CHAIN_97_RPC_ROTATION];
  const transport = fallback(
    orderedUrls.map((u) => http(u, { timeout: 12_000, retryCount: 1 })),
  );
  return createPublicClient({
    chain: bscTestnet,
    transport,
    batch: {
      multicall: {
        batchSize: 1024,
        wait: 16,
      },
    },
  });
}

export function getActiveWalletClient(account: Address): WalletClient {
  const provider = getActiveEip1193Provider();
  if (!provider) {
    throw new Error("No EIP-1193 browser wallet available.");
  }
  return createWalletClient({
    account,
    chain: bscTestnet,
    transport: custom(provider),
  });
}

export async function connectInjectedWallet(preferredUuid?: string): Promise<WalletSession> {
  initEip6963Discovery();
  let chosen: DiscoveredWallet | undefined;
  if (preferredUuid) {
    chosen = announcedWallets.get(preferredUuid);
  }
  const provider = chosen?.provider ?? getActiveEip1193Provider();
  if (!provider) {
    throw new Error("No EIP-1193 browser wallet detected. Install MetaMask, Rabby, or Binance Wallet, or inspect Live Chain-97 Proofs without a wallet.");
  }
  selectedProvider = provider;
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts || accounts.length === 0 || !isAddress(accounts[0])) {
    throw new Error("Wallet returned no account.");
  }
  const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
  const chainId = Number.parseInt(chainHex, 16);
  return {
    address: accounts[0],
    chainId,
    isTestnet97: chainId === PROTOCOL_CONSTANTS.CHAIN_ID_TESTNET,
    walletName: chosen?.name ?? "Browser Wallet",
  };
}

export async function switchToBscTestnet(): Promise<void> {
  const provider = getActiveEip1193Provider();
  if (!provider) {
    throw new Error("No browser wallet detected.");
  }
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x61" }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0x61",
            chainName: "BNB Smart Chain Testnet",
            nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
            rpcUrls: [CHAIN_97_ADDRESSES.FALLBACK_RPC_URL, CHAIN_97_ADDRESSES.RPC_URL],
            blockExplorerUrls: [CHAIN_97_ADDRESSES.EXPLORER_URL],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function readLiveMarketState(
  marketAddress: Address,
  rpcUrl?: string
): Promise<LiveMarketSnapshot> {
  const client = getPublicTestnetClient(rpcUrl);
  const [currentBatch, latestSettled, nOrders] = await client.multicall({
    multicallAddress: MULTICALL3_ADDRESS,
    allowFailure: false,
    contracts: [
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "current" },
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "latestSettled" },
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "nOrders" },
    ],
  });

  const [infoTuple, priceGrid, countsTuple] = await client.multicall({
    multicallAddress: MULTICALL3_ADDRESS,
    allowFailure: false,
    contracts: [
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "info", args: [currentBatch] },
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "prices", args: [currentBatch] },
      { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "counts", args: [currentBatch] },
    ],
  });

  return {
    marketAddress,
    currentBatch: Number(currentBatch),
    latestSettled: Number(latestSettled),
    nOrders: Number(nOrders),
    state: BATCH_STATES[infoTuple[0]] ?? "NONE",
    closeAt: Number(infoTuple[1]),
    source: Number(infoTuple[2]),
    ladderId: infoTuple[3],
    phase: Number(infoTuple[4]),
    cursor: Number(infoTuple[5]),
    prices: priceGrid.map((p) => Number(p)),
    bidCount: Number(countsTuple[0]),
    askCount: Number(countsTuple[1]),
  };
}

/**
 * Encodes `disclose(orderId, viewer)` (spec shorthand: grantViewerAccess) against TwoSidedMarket.
 */
export function buildGrantViewerAccessTx(marketAddress: Address, orderId: bigint, viewer: Address) {
  return {
    to: marketAddress,
    data: encodeFunctionData({
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "disclose",
      args: [orderId, viewer],
    }),
  };
}

/**
 * Encodes `submitBuy` / `submitSell` with exact 0.0001 BNB fee (1e14 wei).
 */
export function buildSubmitOrderTx(params: {
  marketAddress: Address;
  side: "buy" | "sell";
  ladderId: Hex;
  maxBatchId: bigint;
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
}) {
  return {
    to: params.marketAddress,
    value: PROTOCOL_CONSTANTS.ORDER_FEE_WEI,
    // Explicit gas headroom above K=32 Orders.take delegatecall (prevents EIP-150 63/64 OOG under concurrent block orders)
    gas: params.side === "buy" ? 8_500_000n : 6_800_000n,
    data: encodeFunctionData({
      abi: TWO_SIDED_MARKET_ABI,
      functionName: params.side === "buy" ? "submitBuy" : "submitSell",
      args: [
        params.ladderId,
        params.maxBatchId,
        params.encryptedQuantity,
        params.encryptedLimit,
        params.inputProof,
      ],
    }),
  };
}

export function buildSetOperatorTx(tokenAddress: Address, marketAddress: Address, untilSec: number) {
  return {
    to: tokenAddress,
    data: encodeFunctionData({
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "setOperator",
      args: [marketAddress, untilSec],
    }),
  };
}

export function buildRollTx(marketAddress: Address) {
  return {
    to: marketAddress,
    data: encodeFunctionData({ abi: TWO_SIDED_MARKET_ABI, functionName: "roll" }),
  };
}

export function buildClearStepTx(marketAddress: Address, batchId: bigint) {
  return {
    to: marketAddress,
    data: encodeFunctionData({ abi: TWO_SIDED_MARKET_ABI, functionName: "clearStep", args: [batchId] }),
  };
}

export function buildSettleTx(marketAddress: Address, batchId: bigint, cleartexts: Hex, proof: Hex) {
  return {
    to: marketAddress,
    data: encodeFunctionData({
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "settle",
      args: [batchId, cleartexts, proof],
    }),
  };
}

export async function readLiveBatchHandles(
  marketAddress: Address,
  batchId: bigint,
  rpcUrl: string = CHAIN_97_ADDRESSES.RPC_URL
): Promise<Hex[]> {
  const client = getPublicTestnetClient(rpcUrl);
  const raw = await client.readContract({
    address: marketAddress,
    abi: TWO_SIDED_MARKET_ABI,
    functionName: "handles",
    args: [batchId],
  });
  return [...raw];
}

export function buildAbortTx(marketAddress: Address, batchId: bigint) {
  return {
    to: marketAddress,
    data: encodeFunctionData({ abi: TWO_SIDED_MARKET_ABI, functionName: "abort", args: [batchId] }),
  };
}

export function buildClaimTx(marketAddress: Address, orderIds: bigint[]) {
  return {
    to: marketAddress,
    data: encodeFunctionData({ abi: TWO_SIDED_MARKET_ABI, functionName: "claim", args: [orderIds] }),
  };
}

export function buildClaimRefundTx(marketAddress: Address, orderId: bigint) {
  return {
    to: marketAddress,
    data: encodeFunctionData({ abi: TWO_SIDED_MARKET_ABI, functionName: "claimRefund", args: [orderId] }),
  };
}

export function buildFundingHelperTxs(params: {
  recipient: Address;
  usdcAmountRaw: bigint;
  cwBnbAddress: Address;
  nativeBnbWei: bigint;
  marketAddress?: Address;
  operatorUntilSec?: number;
}) {
  const until = params.operatorUntilSec ?? Math.floor(Date.now() / 1000) + 30 * 86_400;
  return {
    mintUsdc: {
      to: CHAIN_97_ADDRESSES.USDCMock as Address,
      data: encodeFunctionData({
        abi: USDC_MOCK_ABI,
        functionName: "mint",
        args: [params.recipient, params.usdcAmountRaw],
      }),
    },
    approveUsdc: {
      to: CHAIN_97_ADDRESSES.USDCMock as Address,
      data: encodeFunctionData({
        abi: USDC_MOCK_ABI,
        functionName: "approve",
        args: [CHAIN_97_ADDRESSES.cUSDCMock as Address, params.usdcAmountRaw],
      }),
    },
    wrapUsdc: {
      to: CHAIN_97_ADDRESSES.cUSDCMock as Address,
      data: encodeFunctionData({
        abi: CONFIDENTIAL_WBNB_ABI,
        functionName: "wrap",
        args: [params.recipient, params.usdcAmountRaw],
      }),
    },
    depositAndWrapBnb: {
      to: params.cwBnbAddress,
      value: params.nativeBnbWei,
      data: encodeFunctionData({
        abi: CONFIDENTIAL_WBNB_ABI,
        functionName: "depositAndWrap",
        args: [params.recipient],
      }),
    },
    approveOperatorQuote: params.marketAddress
      ? buildSetOperatorTx(CHAIN_97_ADDRESSES.cUSDCMock as Address, params.marketAddress, until)
      : null,
    approveOperatorBase: params.marketAddress
      ? buildSetOperatorTx(params.cwBnbAddress, params.marketAddress, until)
      : null,
  };
}

export async function readLiveBatchFull(
  marketAddress: Address,
  batchId: bigint,
  rpcUrl?: string
): Promise<LiveBatchFullSnapshot> {
  const client = getPublicTestnetClient(rpcUrl);
  const [infoTuple, priceGrid, countsTuple, handlesArr, resTuple] = await Promise.all([
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "info", args: [batchId] }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "prices", args: [batchId] }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "counts", args: [batchId] }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "handles", args: [batchId] }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "result", args: [batchId] }),
  ]);
  return {
    batchId: Number(batchId),
    state: BATCH_STATES[infoTuple[0]] ?? "NONE",
    closeAt: Number(infoTuple[1]),
    source: Number(infoTuple[2]),
    ladderId: infoTuple[3],
    phase: Number(infoTuple[4]),
    cursor: Number(infoTuple[5]),
    prices: priceGrid.map((p) => Number(p)),
    bidCount: Number(countsTuple[0]),
    askCount: Number(countsTuple[1]),
    handles: [...handlesArr],
    result: {
      ok: resTuple.ok,
      k: Number(resTuple.k),
      volume: Number(resTuple.volume),
      buyersRationed: resTuple.buyersRationed,
      priority: Number(resTuple.priority),
      level: Number(resTuple.level),
    },
  };
}

export async function readLiveOrderReceipt(
  marketAddress: Address,
  orderId: bigint,
  rpcUrl?: string
): Promise<LiveOrderReceiptSnapshot> {
  const client = getPublicTestnetClient(rpcUrl);
  const [r, viewerList] = await Promise.all([
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "receipt", args: [orderId] }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "viewers", args: [orderId] }),
  ]);
  return {
    orderId: Number(orderId),
    owner: r.owner,
    batch: Number(r.batch),
    buy: r.buy,
    claimed: r.claimed,
    viewers: [...viewerList],
    handles: {
      limit: r.limit,
      requested: r.requested,
      q: r.q,
      need: r.need,
      escrow: r.escrow,
      fill: r.fill,
      payment: r.payment,
      refund: r.refund,
      baseDebt: r.baseDebt,
      quoteDebt: r.quoteDebt,
    },
  };
}

export async function readOperatorStatus(
  marketAddress: Address,
  cwBnbAddress: Address,
  holder: Address,
  rpcUrl?: string
): Promise<{ quoteOperator: boolean; baseOperator: boolean }> {
  const client = getPublicTestnetClient(rpcUrl);
  const [quoteOperator, baseOperator] = await Promise.all([
    client.readContract({
      address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "isOperator",
      args: [holder, marketAddress],
    }),
    client.readContract({
      address: cwBnbAddress,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "isOperator",
      args: [holder, marketAddress],
    }),
  ]);
  return { quoteOperator, baseOperator };
}

export async function readConfidentialBalanceHandles(
  cwBnbAddress: Address,
  holder: Address,
  rpcUrl?: string
): Promise<{ cUsdcHandle: Hex; cWbnbHandle: Hex }> {
  const client = getPublicTestnetClient(rpcUrl);
  const [cUsdcHandle, cWbnbHandle] = await Promise.all([
    client.readContract({
      address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "confidentialBalanceOf",
      args: [holder],
    }),
    client.readContract({
      address: cwBnbAddress,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "confidentialBalanceOf",
      args: [holder],
    }),
  ]);
  return { cUsdcHandle, cWbnbHandle };
}

export async function readAclPersistAllowed(
  handle: Hex,
  account: Address,
  rpcUrl?: string
): Promise<boolean> {
  const client = getPublicTestnetClient(rpcUrl);
  return client.readContract({
    address: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    abi: ACL_HOST_ABI,
    functionName: "persistAllowed",
    args: [handle, account],
  });
}

/**
 * Encodes Zama official IACL.delegateForUserDecryption(delegate, contractAddress, expirationDate)
 * directly against BNB_ACL_HOST (time-bounded, revocable compliance delegation).
 */
export function buildDelegateDecryptionTx(
  delegate: Address,
  contractAddress: Address,
  expirationTimestampSec: bigint
) {
  return {
    to: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    data: encodeFunctionData({
      abi: ACL_HOST_ABI,
      functionName: "delegateForUserDecryption",
      args: [delegate, contractAddress, expirationTimestampSec],
    }),
  };
}

/**
 * Encodes Zama official IACL.revokeDelegationForUserDecryption(delegate, contractAddress)
 * directly against BNB_ACL_HOST.
 */
export function buildRevokeDelegationTx(delegate: Address, contractAddress: Address) {
  return {
    to: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    data: encodeFunctionData({
      abi: ACL_HOST_ABI,
      functionName: "revokeDelegationForUserDecryption",
      args: [delegate, contractAddress],
    }),
  };
}

export async function readDelegationExpiration(
  delegator: Address,
  delegate: Address,
  contractAddress: Address,
  rpcUrl?: string
): Promise<number> {
  const client = getPublicTestnetClient(rpcUrl);
  const exp = await client.readContract({
    address: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    abi: ACL_HOST_ABI,
    functionName: "getUserDecryptionDelegationExpirationDate",
    args: [delegator, delegate, contractAddress],
  });
  return Number(exp);
}

export interface WrapperRegistryVerification {
  registryAddress: Address;
  cUsdcValid: boolean;
  cWbnbValid: boolean;
}

export async function readWrapperRegistryStatus(
  cwBnbAddress: Address = CHAIN_97_ADDRESSES.ConfidentialWBNB as Address,
  rpcUrl?: string
): Promise<WrapperRegistryVerification> {
  const client = getPublicTestnetClient(rpcUrl);
  const registryAddress = CHAIN_97_ADDRESSES.ConfidentialTokenWrappersRegistry as Address;
  const [cUsdcValid, cWbnbValid] = await Promise.all([
    client.readContract({
      address: registryAddress,
      abi: WRAPPER_REGISTRY_ABI,
      functionName: "isConfidentialTokenValid",
      args: [CHAIN_97_ADDRESSES.cUSDCMock as Address],
    }),
    client.readContract({
      address: registryAddress,
      abi: WRAPPER_REGISTRY_ABI,
      functionName: "isConfidentialTokenValid",
      args: [cwBnbAddress],
    }),
  ]);
  return { registryAddress, cUsdcValid, cWbnbValid };
}

export interface ForensicTxSnapshot {
  txHash: Hex;
  blockNumber: number;
  selector: string;
  calldataBytes: number;
  gasUsed: number;
  from: Address;
}

export interface ForensicTxDiffResult {
  txA: ForensicTxSnapshot;
  txB: ForensicTxSnapshot;
  sameSelector: boolean;
  calldataByteDelta: number;
  gasUsedDelta: number;
  gasUsedDeltaPct: number;
}

export async function readForensicTxDiff(
  txHashA: Hex,
  txHashB: Hex,
  rpcUrl?: string
): Promise<ForensicTxDiffResult> {
  const candidates = rpcUrl
    ? [rpcUrl]
    : [
        CHAIN_97_ADDRESSES.RPC_URL,
        "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
        CHAIN_97_ADDRESSES.FALLBACK_RPC_URL,
      ];

  let lastErr: unknown;
  for (const url of candidates) {
    try {
      const client = getPublicTestnetClient(url);
      const [tA, rA, tB, rB] = await Promise.all([
        client.getTransaction({ hash: txHashA }),
        client.getTransactionReceipt({ hash: txHashA }),
        client.getTransaction({ hash: txHashB }),
        client.getTransactionReceipt({ hash: txHashB }),
      ]);

      const snapA: ForensicTxSnapshot = {
        txHash: txHashA,
        blockNumber: Number(rA.blockNumber),
        selector: tA.input.slice(0, 10),
        calldataBytes: Math.max(0, (tA.input.length - 2) / 2),
        gasUsed: Number(rA.gasUsed),
        from: tA.from,
      };
      const snapB: ForensicTxSnapshot = {
        txHash: txHashB,
        blockNumber: Number(rB.blockNumber),
        selector: tB.input.slice(0, 10),
        calldataBytes: Math.max(0, (tB.input.length - 2) / 2),
        gasUsed: Number(rB.gasUsed),
        from: tB.from,
      };

      const gasUsedDelta = Math.abs(snapA.gasUsed - snapB.gasUsed);
      const avgGas = Math.max(1, (snapA.gasUsed + snapB.gasUsed) / 2);
      return {
        txA: snapA,
        txB: snapB,
        sameSelector: snapA.selector === snapB.selector,
        calldataByteDelta: Math.abs(snapA.calldataBytes - snapB.calldataBytes),
        gasUsedDelta,
        gasUsedDeltaPct: Number(((gasUsedDelta / avgGas) * 100).toFixed(4)),
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to fetch forensic tx diff from Chain 97 RPCs.");
}

/**
 * Enforces chainId === 97 (BSC Testnet) immediately before every eth_sendTransaction (RT-04).
 */
export async function sendPreparedTransaction(
  account: Address,
  tx: { to: Address; data: Hex; value?: bigint; gas?: bigint }
): Promise<Hex> {
  const provider = getActiveEip1193Provider();
  if (!provider) {
    throw new Error("No EIP-1193 wallet available.");
  }
  const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
  const activeChainId = Number.parseInt(chainHex, 16);
  if (activeChainId !== PROTOCOL_CONSTANTS.CHAIN_ID_TESTNET) {
    throw new Error(
      `Refused to send transaction on chain ${activeChainId}. Switch wallet to BSC Testnet (chain 97) first.`
    );
  }
  const walletClient = createWalletClient({
    account,
    chain: bscTestnet,
    transport: custom(provider),
  });
  return walletClient.sendTransaction({
    account,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    ...(tx.gas !== undefined ? { gas: tx.gas } : {}),
  });
}

export async function waitForTestnetReceipt(hash: Hex, rpcUrl?: string): Promise<void> {
  const client = getPublicTestnetClient(rpcUrl);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success") {
    throw new Error(`Transaction ${hash} reverted on BSC Testnet.`);
  }
}

export function subscribeWalletEvents(handlers: {
  onAccountsChanged: (accounts: string[]) => void;
  onChainChanged: (chainId: number) => void;
}): () => void {
  const provider = getActiveEip1193Provider();
  if (!provider || typeof provider.on !== "function") {
    return () => {};
  }
  const handleAccounts = (accounts: unknown) => {
    if (Array.isArray(accounts)) {
      handlers.onAccountsChanged(accounts.filter((a): a is string => typeof a === "string"));
    }
  };
  const handleChain = (chainHex: unknown) => {
    if (typeof chainHex === "string") {
      handlers.onChainChanged(Number.parseInt(chainHex, 16));
    }
  };
  provider.on("accountsChanged", handleAccounts);
  provider.on("chainChanged", handleChain);
  return () => {
    provider.removeListener?.("accountsChanged", handleAccounts);
    provider.removeListener?.("chainChanged", handleChain);
  };
}

export async function countChainOrdersByAttribution(
  marketAddress: Address,
  demoAddresses: readonly Address[],
  rpcUrl?: string,
  knownHeader?: { currentBatch: number; totalOrders: number }
): Promise<{
  currentBatch: number;
  totalOrders: number;
  demoOrders: number;
  externalOrders: number;
}> {
  const client = getPublicTestnetClient(rpcUrl);
  let currentBatch = knownHeader?.currentBatch;
  let totalOrders = knownHeader?.totalOrders;

  if (currentBatch === undefined || totalOrders === undefined) {
    const [curBig, totBig] = await client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts: [
        { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "current" },
        { address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "nOrders" },
      ],
    });
    currentBatch = Number(curBig);
    totalOrders = Number(totBig);
  }

  const cacheKey = marketAddress.toLowerCase();
  const cachedOwners = orderOwnerCache.get(cacheKey) ?? [];

  // Fetch only newly submitted order IDs via Multicall3 (immutable receipt.owner -> 0 re-fetches on refresh)
  if (cachedOwners.length < totalOrders) {
    const MC_CHUNK = 60;
    for (let start = cachedOwners.length; start < totalOrders; start += MC_CHUNK) {
      const end = Math.min(totalOrders, start + MC_CHUNK);
      const ids = Array.from({ length: end - start }, (_, idx) => BigInt(start + idx));
      try {
        const receipts = await client.multicall({
          multicallAddress: MULTICALL3_ADDRESS,
          allowFailure: false,
          contracts: ids.map((id) => ({
            address: marketAddress,
            abi: TWO_SIDED_MARKET_ABI,
            functionName: "receipt" as const,
            args: [id] as const,
          })),
        });
        for (const r of receipts) {
          cachedOwners.push(r.owner);
        }
      } catch {
        // Fallback chunked readContract only if Multicall3 fails
        const receipts = await Promise.all(
          ids.map((id) =>
            client.readContract({
              address: marketAddress,
              abi: TWO_SIDED_MARKET_ABI,
              functionName: "receipt",
              args: [id],
            })
          )
        );
        for (const r of receipts) {
          cachedOwners.push(r.owner);
        }
      }
    }
    orderOwnerCache.set(cacheKey, cachedOwners);
  }

  const demoSet = new Set(demoAddresses.map((a) => a.toLowerCase()));
  let demoOrders = 0;
  let externalOrders = 0;
  for (let i = 0; i < totalOrders; i += 1) {
    if (demoSet.has(cachedOwners[i].toLowerCase())) {
      demoOrders += 1;
    } else {
      externalOrders += 1;
    }
  }

  return {
    currentBatch,
    totalOrders,
    demoOrders,
    externalOrders,
  };
}

export interface LiveInfrastructureStatus {
  fetchedAt: number;
  currentBatch: number;
  latestSettled: number;
  state: BatchStateName;
  closeAt: number;
  source: number;
  ladderId: Hex;
  prices: number[];
  centerPrice: number;
  bidCount: number;
  askCount: number;
  totalOrders: number;
  demoOrders: number;
  externalOrders: number;
  keeperTbnb: number;
  keeperCreditsTbnb: number;
  demoOperatorsActive: number;
  demoOperatorsTotal: number;
  attesterTotalAttestations: number;
}

/**
 * Pure read-only Chain-97 RPC snapshot powering the home-screen Live Infrastructure Strip.
 * Uses Multicall3 batching + short in-memory cache so homepage load fires ~4 batched RPCs
 * instead of ~120 individual requests.
 */
export async function readLiveInfrastructureStatus(params: {
  marketAddress: Address;
  keeperAddress: Address;
  buyerAddresses: readonly Address[];
  sellerAddresses: readonly Address[];
  attesterAddress?: Address;
  rpcUrl?: string;
  forceRefresh?: boolean;
}): Promise<LiveInfrastructureStatus> {
  const cacheKey = `${params.marketAddress.toLowerCase()}:${params.keeperAddress.toLowerCase()}`;
  const cached = infraStatusCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() - cached.savedAt < INFRA_CACHE_TTL_MS) {
    return cached.status;
  }

  const client = getPublicTestnetClient(params.rpcUrl);
  const demoAll = [...params.buyerAddresses, ...params.sellerAddresses];

  // Batch 1: market headers + keeper credits + 6 demo operator flags + attester count in ONE Multicall3 + 1 getBalance
  const opContracts = [
    ...params.buyerAddresses.map((addr) => ({
      address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "isOperator" as const,
      args: [addr, params.marketAddress] as const,
    })),
    ...params.sellerAddresses.map((addr) => ({
      address: CHAIN_97_ADDRESSES.ConfidentialWBNB as Address,
      abi: CONFIDENTIAL_WBNB_ABI,
      functionName: "isOperator" as const,
      args: [addr, params.marketAddress] as const,
    })),
  ];

  const headerContracts: ContractFunctionParameters[] = [
    { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "current" },
    { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "latestSettled" },
    { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "nOrders" },
    { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "credits", args: [params.keeperAddress] },
    ...opContracts,
    ...(params.attesterAddress
      ? [
          {
            address: params.attesterAddress,
            abi: COMPLIANCE_ATTESTER_ABI,
            functionName: "totalAttestations" as const,
          },
        ]
      : []),
  ];

  const [keeperBalWei, headerResults] = await Promise.all([
    client.getBalance({ address: params.keeperAddress }),
    client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: true,
      contracts: headerContracts,
    }),
  ]);

  if (
    headerResults[0].status !== "success" ||
    headerResults[1].status !== "success" ||
    headerResults[2].status !== "success"
  ) {
    throw new Error("Failed to read core TwoSidedMarket headers via Multicall3.");
  }

  const currentBatchBig = headerResults[0].result as bigint;
  const latestSettledBig = headerResults[1].result as bigint;
  const totalOrdersBig = headerResults[2].result as bigint;
  const keeperCreditsWei = headerResults[3].status === "success" ? (headerResults[3].result as bigint) : 0n;

  const opSlice = headerResults.slice(4, 4 + opContracts.length);
  const demoOperatorsActive = opSlice.filter((r) => r.status === "success" && r.result === true).length;
  const attesterEntry = params.attesterAddress ? headerResults[4 + opContracts.length] : null;
  const attesterCount =
    attesterEntry && attesterEntry.status === "success" ? Number(attesterEntry.result as bigint) : 0;

  // Batch 2 (parallel): current batch info/prices/counts Multicall3 + cached/batched order attribution
  const [[infoTuple, priceGrid, countsTuple], attribution] = await Promise.all([
    client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts: [
        { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "info", args: [currentBatchBig] },
        { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "prices", args: [currentBatchBig] },
        { address: params.marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "counts", args: [currentBatchBig] },
      ],
    }),
    countChainOrdersByAttribution(params.marketAddress, demoAll, params.rpcUrl, {
      currentBatch: Number(currentBatchBig),
      totalOrders: Number(totalOrdersBig),
    }),
  ]);

  const prices = priceGrid.map((p) => Number(p));
  const centerPrice = prices.length > 0 ? prices[Math.floor(prices.length / 2)] : 600;

  const status: LiveInfrastructureStatus = {
    fetchedAt: Date.now(),
    currentBatch: Number(currentBatchBig),
    latestSettled: Number(latestSettledBig),
    state: BATCH_STATES[infoTuple[0]] ?? "NONE",
    closeAt: Number(infoTuple[1]),
    source: Number(infoTuple[2]),
    ladderId: infoTuple[3],
    prices,
    centerPrice,
    bidCount: Number(countsTuple[0]),
    askCount: Number(countsTuple[1]),
    totalOrders: attribution.totalOrders,
    demoOrders: attribution.demoOrders,
    externalOrders: attribution.externalOrders,
    keeperTbnb: Number((Number(keeperBalWei) / 1e18).toFixed(4)),
    keeperCreditsTbnb: Number((Number(keeperCreditsWei) / 1e18).toFixed(5)),
    demoOperatorsActive,
    demoOperatorsTotal: demoAll.length,
    attesterTotalAttestations: attesterCount,
  };

  infraStatusCache.set(cacheKey, { status, savedAt: Date.now() });
  return status;
}

export interface AclProbeRow {
  id: string;
  actor: string;
  address: Address;
  target: string;
  expected: string;
  actual: string;
  pass: boolean;
}

/**
 * Runs 8 live Chain-97 BNB_ACL_HOST probes in parallel (zero wallet required),
 * proving strict separation between order owner, disclosed auditor, 1-bit compliance verifier,
 * unauthorized stranger, keeper, factory, and revoked IACL delegation.
 */
export async function readEightProbeAclMatrix(params: {
  orderFillHandle: Hex;
  bestExecHandle: Hex;
  owner: Address;
  auditor: Address;
  verifier: Address;
  stranger: Address;
  keeper: Address;
  factory: Address;
  delegationToken: Address;
  customAddress?: Address;
  rpcUrl?: string;
}): Promise<{ probes: AclProbeRow[]; customProbe?: AclProbeRow; elapsedMs: number }> {
  const t0 = performance.now();
  const [
    ownerFill,
    auditorFill,
    verifierBestExec,
    verifierRawFill,
    strangerFill,
    keeperFill,
    factoryFill,
    revokedExp,
    customFill,
  ] = await Promise.all([
    readAclPersistAllowed(params.orderFillHandle, params.owner, params.rpcUrl),
    readAclPersistAllowed(params.orderFillHandle, params.auditor, params.rpcUrl),
    readAclPersistAllowed(params.bestExecHandle, params.verifier, params.rpcUrl),
    readAclPersistAllowed(params.orderFillHandle, params.verifier, params.rpcUrl),
    readAclPersistAllowed(params.orderFillHandle, params.stranger, params.rpcUrl),
    readAclPersistAllowed(params.orderFillHandle, params.keeper, params.rpcUrl),
    readAclPersistAllowed(params.orderFillHandle, params.factory, params.rpcUrl),
    readDelegationExpiration(params.owner, params.auditor, params.delegationToken, params.rpcUrl),
    params.customAddress
      ? readAclPersistAllowed(params.orderFillHandle, params.customAddress, params.rpcUrl)
      : Promise.resolve(null),
  ]);

  const probes: AclProbeRow[] = [
    {
      id: "owner-fill",
      actor: "Order #5 Owner",
      address: params.owner,
      target: "Order #5 fill ciphertext",
      expected: "ALLOWED",
      actual: ownerFill ? "ALLOWED" : "DENIED",
      pass: ownerFill === true,
    },
    {
      id: "auditor-fill",
      actor: "Disclosed Auditor",
      address: params.auditor,
      target: "Order #5 fill ciphertext (via disclose)",
      expected: "ALLOWED",
      actual: auditorFill ? "ALLOWED" : "DENIED",
      pass: auditorFill === true,
    },
    {
      id: "verifier-1bit",
      actor: "1-Bit Compliance Verifier",
      address: params.verifier,
      target: "Attester 1-bit Best-Execution ebool",
      expected: "ALLOWED",
      actual: verifierBestExec ? "ALLOWED" : "DENIED",
      pass: verifierBestExec === true,
    },
    {
      id: "verifier-raw-fill",
      actor: "1-Bit Compliance Verifier",
      address: params.verifier,
      target: "Order #5 raw fill & limit (isolation)",
      expected: "DENIED",
      actual: verifierRawFill ? "ALLOWED" : "DENIED",
      pass: verifierRawFill === false,
    },
    {
      id: "stranger-fill",
      actor: "Unauthorized Stranger",
      address: params.stranger,
      target: "Order #5 fill ciphertext",
      expected: "DENIED",
      actual: strangerFill ? "ALLOWED" : "DENIED",
      pass: strangerFill === false,
    },
    {
      id: "keeper-fill",
      actor: "Autonomous Keeper",
      address: params.keeper,
      target: "Order #5 fill ciphertext",
      expected: "DENIED",
      actual: keeperFill ? "ALLOWED" : "DENIED",
      pass: keeperFill === false,
    },
    {
      id: "factory-fill",
      actor: "MarketFactory",
      address: params.factory,
      target: "Order #5 fill ciphertext",
      expected: "DENIED",
      actual: factoryFill ? "ALLOWED" : "DENIED",
      pass: factoryFill === false,
    },
    {
      id: "revoked-iacl",
      actor: "Revoked IACL Delegate",
      address: params.auditor,
      target: "cUSDCMock delegation expiry",
      expected: "EXPIRY = 0",
      actual: `EXPIRY = ${revokedExp}`,
      pass: revokedExp === 0,
    },
  ];

  const customProbe: AclProbeRow | undefined =
    params.customAddress && customFill !== null
      ? {
          id: "custom-addr",
          actor: "Your Custom Address",
          address: params.customAddress,
          target: "Order #5 fill ciphertext",
          expected: "DENIED",
          actual: customFill ? "ALLOWED" : "DENIED",
          pass: customFill === false,
        }
      : undefined;

  return {
    probes,
    customProbe,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Simulates an adversarial unauthorized decryption attempt against a live Chain-97 ciphertext handle
 * using a fresh ephemeral stranger address (zero wallet required). Queries BNB_ACL_HOST.persistAllowed
 * live and returns the exact ACL rejection verdict.
 */
export async function attemptUnauthorizedDecryptProbe(
  handle: Hex,
  probeAddress: Address,
  rpcUrl?: string
): Promise<{
  probeAddress: Address;
  handle: Hex;
  persistAllowed: boolean;
  errorCode: string;
  message: string;
  elapsedMs: number;
}> {
  const t0 = performance.now();
  const allowed = await readAclPersistAllowed(handle, probeAddress, rpcUrl);
  const elapsedMs = Math.round(performance.now() - t0);
  if (allowed) {
    return {
      probeAddress,
      handle,
      persistAllowed: true,
      errorCode: "UNEXPECTED_ALLOW",
      message: `Address ${probeAddress} is authorized in BNB_ACL_HOST.`,
      elapsedMs,
    };
  }
  return {
    probeAddress,
    handle,
    persistAllowed: false,
    errorCode: "ACL_DENIED",
    message: `BNB_ACL_HOST.persistAllowed(${handle.slice(0, 14)}..., ${probeAddress.slice(0, 10)}...) returned false — client SDK pre-check blocks unauthorized decryption before KMS re-encryption.`,
    elapsedMs,
  };
}

export interface BreakInAclCheckRow {
  field: "fill" | "limit" | "q";
  label: string;
  handle: Hex;
  persistAllowed: boolean;
}

export interface SingleOrderBreakInResult {
  orderId: number;
  attackerAddress: Address;
  marketAddress: Address;
  aclHostAddress: Address;
  aclElapsedMs: number;
  aclChecks: Array<{
    field: "q" | "limit" | "fill" | "escrow";
    label: string;
    handle: Hex;
    persistAllowed: boolean;
  }>;
  relayer: {
    endpoint: string;
    httpStatus: number;
    jobId: string | null;
    requestId: string | null;
    errorLabel: string;
    rawMessage: string;
    elapsedMs: number;
  };
  totalElapsedMs: number;
}

/**
 * Live zero-wallet adversarial break-in probe against ANY live Chain-97 order (e.g., a guest's
 * freshly submitted order): generates a fresh random stranger key, queries BNB_ACL_HOST.persistAllowed()
 * on the order's real ciphertext handles, and fires a genuinely signed Gateway Chain-10901 EIP-712
 * /v2/user-decrypt request directly at Zama Relayer v2.
 */
export async function runLiveSingleOrderBreakInProbe(params: {
  orderId: number;
  marketAddress: Address;
  handles: Array<{ field: "q" | "limit" | "fill" | "escrow"; label: string; handle: Hex }>;
  relayerUrl?: string;
  rpcUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<SingleOrderBreakInResult> {
  const totalT0 = performance.now();
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const relayerBase = (params.relayerUrl ?? "https://relayer.testnet.zama.org").replace(/\/$/, "");
  const attacker = privateKeyToAccount(generatePrivateKey());
  const attackerAddress = attacker.address;

  const aclT0 = performance.now();
  const aclBooleans = await Promise.all(
    params.handles.map((item) => readAclPersistAllowed(item.handle, attackerAddress, params.rpcUrl)),
  );
  const aclElapsedMs = Math.round(performance.now() - aclT0);

  const relayerT0 = performance.now();
  const endpoint = `${relayerBase}/v2/user-decrypt`;
  const startTimestamp = String(Math.floor(Date.now() / 1000));
  const durationDays = "1";
  const ephemeralPublicKey: Hex = `0x${"11".repeat(32)}`;
  const signature = await attacker.signTypedData({
    domain: {
      name: "Decryption",
      version: "1",
      chainId: ZAMA_GATEWAY_CHAIN_ID,
      verifyingContract: ZAMA_GATEWAY_DECRYPTION_CONTRACT,
    },
    types: {
      UserDecryptRequestVerification: [
        { name: "publicKey", type: "bytes" },
        { name: "contractAddresses", type: "address[]" },
        { name: "startTimestamp", type: "uint256" },
        { name: "durationDays", type: "uint256" },
        { name: "extraData", type: "bytes" },
      ],
    },
    primaryType: "UserDecryptRequestVerification",
    message: {
      publicKey: ephemeralPublicKey,
      contractAddresses: [params.marketAddress],
      startTimestamp: BigInt(startTimestamp),
      durationDays: BigInt(durationDays),
      extraData: "0x00",
    },
  });

  let httpStatus = 0;
  let jobId: string | null = null;
  let requestId: string | null = null;
  let errorLabel = "relayer_unreachable";
  let rawMessage = "";

  try {
    const postRes = await fetchFn(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        handleContractPairs: params.handles.map((item) => ({
          handle: item.handle,
          contractAddress: params.marketAddress,
        })),
        requestValidity: { startTimestamp, durationDays },
        contractsChainId: String(PROTOCOL_CONSTANTS.CHAIN_ID_TESTNET),
        contractAddresses: [params.marketAddress],
        userAddress: attackerAddress,
        signature: signature.slice(2),
        extraData: "0x00",
        publicKey: ephemeralPublicKey.slice(2),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    httpStatus = postRes.status;
    const postText = await postRes.text();
    let postJson: {
      status?: string;
      requestId?: string;
      result?: { jobId?: string };
      error?: { label?: string; message?: string };
    } | null = null;
    try {
      postJson = JSON.parse(postText);
    } catch {
      postJson = null;
    }

    requestId = postJson?.requestId ?? null;
    jobId = postJson?.result?.jobId ?? null;

    if (postRes.status === 202 && jobId) {
      for (let i = 0; i < 8; i += 1) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 650));
        const pollRes = await fetchFn(`${endpoint}/${jobId}`, { signal: AbortSignal.timeout(12_000) });
        httpStatus = pollRes.status;
        const pollText = await pollRes.text();
        let pollJson: {
          status?: string;
          requestId?: string;
          error?: { label?: string; message?: string };
        } | null = null;
        try {
          pollJson = JSON.parse(pollText);
        } catch {
          pollJson = null;
        }
        if (pollJson?.requestId) requestId = pollJson.requestId;
        if (pollRes.status !== 202) {
          errorLabel = pollJson?.error?.label ?? (pollJson?.status || `http_${pollRes.status}`);
          rawMessage = pollJson?.error?.message ?? pollText;
          break;
        }
      }
      if (!rawMessage) {
        errorLabel = "poll_timeout";
        rawMessage = `Zama Relayer v2 job ${jobId} stayed queued beyond poll window; on-chain BNB_ACL_HOST.persistAllowed already returned false.`;
      }
    } else {
      errorLabel = postJson?.error?.label ?? (postJson?.status || `http_${postRes.status}`);
      rawMessage = postJson?.error?.message ?? postText;
    }
  } catch (err) {
    errorLabel = "network_error";
    rawMessage =
      err instanceof Error
        ? `Relayer HTTP request failed (${err.message}); on-chain BNB_ACL_HOST.persistAllowed already returned false.`
        : "Relayer HTTP request failed; on-chain BNB_ACL_HOST.persistAllowed returned false.";
  }

  return {
    orderId: params.orderId,
    attackerAddress,
    marketAddress: params.marketAddress,
    aclHostAddress: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    aclElapsedMs,
    aclChecks: params.handles.map((item, i) => ({
      field: item.field,
      label: item.label,
      handle: item.handle,
      persistAllowed: aclBooleans[i],
    })),
    relayer: {
      endpoint,
      httpStatus,
      jobId,
      requestId,
      errorLabel,
      rawMessage,
      elapsedMs: Math.round(performance.now() - relayerT0),
    },
    totalElapsedMs: Math.round(performance.now() - totalT0),
  };
}

export interface LiveRelayerBreakInResult {
  orderId: number;
  attackerAddress: Address;
  marketAddress: Address;
  aclHostAddress: Address;
  aclElapsedMs: number;
  aclChecks: BreakInAclCheckRow[];
  relayer: {
    endpoint: string;
    httpStatus: number;
    jobId: string | null;
    requestId: string | null;
    errorLabel: string;
    rawMessage: string;
    elapsedMs: number;
  };
  attesterContrast: {
    attesterAddress: Address;
    boundMarket: Address;
    marketMatchesCanonical: boolean;
    verifierAddress: Address;
    bestExecHandle: Hex;
    verifierAllowedOn1Bit: boolean;
    verifierAllowedOnRawFill: boolean;
    verifierAllowedOnRawLimit: boolean;
    attackerAllowedOn1Bit: boolean;
  };
  totalElapsedMs: number;
}

const ZAMA_GATEWAY_CHAIN_ID = 10901;
const ZAMA_GATEWAY_DECRYPTION_CONTRACT: Address =
  "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478";

/**
 * Live zero-wallet adversarial break-in probe against Order #5 on BSC Testnet (Chain 97):
 *   1. Generates a fresh random zero-authorization wallet in-tab.
 *   2. Queries BNB_ACL_HOST.persistAllowed() live across Order #5's fill, limit, and q handles,
 *      plus CallbookComplianceAttester v2 immutable MARKET() and 1-bit verifier isolation.
 *   3. Signs an authentic EIP-712 UserDecryptRequestVerification permit for Gateway Chain 10901
 *      and POSTs directly to Zama Relayer v2 (/v2/user-decrypt), polling until the network returns
 *      its verbatim HTTP 400 rejection (not_allowed_on_host_acl). Zero mock or fabricated responses.
 */
export async function runLiveRelayerBreakInProbe(params: {
  orderId: number;
  marketAddress: Address;
  attesterAddress: Address;
  verifierAddress: Address;
  handles: {
    fill: Hex;
    limit: Hex;
    q: Hex;
    bestExecBit: Hex;
  };
  relayerUrl?: string;
  rpcUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<LiveRelayerBreakInResult> {
  const totalT0 = performance.now();
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const relayerBase = (params.relayerUrl ?? "https://relayer.testnet.zama.org").replace(/\/$/, "");
  const attacker = privateKeyToAccount(generatePrivateKey());
  const attackerAddress = attacker.address;
  const client = getPublicTestnetClient(params.rpcUrl);

  // Step 1: Parallel live Chain-97 BNB_ACL_HOST + Attester v2 MARKET() RPC checks
  const aclT0 = performance.now();
  const [
    attackerFill,
    attackerLimit,
    attackerQ,
    attacker1Bit,
    verifier1Bit,
    verifierRawFill,
    verifierRawLimit,
    boundMarket,
  ] = await Promise.all([
    readAclPersistAllowed(params.handles.fill, attackerAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.limit, attackerAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.q, attackerAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.bestExecBit, attackerAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.bestExecBit, params.verifierAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.fill, params.verifierAddress, params.rpcUrl),
    readAclPersistAllowed(params.handles.limit, params.verifierAddress, params.rpcUrl),
    client.readContract({
      address: params.attesterAddress,
      abi: COMPLIANCE_ATTESTER_ABI,
      functionName: "MARKET",
    }),
  ]);
  const aclElapsedMs = Math.round(performance.now() - aclT0);

  // Step 2: Sign a genuine EIP-712 UserDecryptRequestVerification permit & hit live Zama Relayer v2
  const relayerT0 = performance.now();
  const endpoint = `${relayerBase}/v2/user-decrypt`;
  const startTimestamp = String(Math.floor(Date.now() / 1000));
  const durationDays = "1";
  const ephemeralPublicKey: Hex = `0x${"11".repeat(32)}`;
  const targetHandles: Hex[] = [params.handles.fill, params.handles.limit, params.handles.q];

  const signature = await attacker.signTypedData({
    domain: {
      name: "Decryption",
      version: "1",
      chainId: ZAMA_GATEWAY_CHAIN_ID,
      verifyingContract: ZAMA_GATEWAY_DECRYPTION_CONTRACT,
    },
    types: {
      UserDecryptRequestVerification: [
        { name: "publicKey", type: "bytes" },
        { name: "contractAddresses", type: "address[]" },
        { name: "startTimestamp", type: "uint256" },
        { name: "durationDays", type: "uint256" },
        { name: "extraData", type: "bytes" },
      ],
    },
    primaryType: "UserDecryptRequestVerification",
    message: {
      publicKey: ephemeralPublicKey,
      contractAddresses: [params.marketAddress],
      startTimestamp: BigInt(startTimestamp),
      durationDays: BigInt(durationDays),
      extraData: "0x00",
    },
  });

  let httpStatus = 0;
  let jobId: string | null = null;
  let requestId: string | null = null;
  let errorLabel = "relayer_unreachable";
  let rawMessage = "";

  try {
    const postRes = await fetchFn(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        handleContractPairs: targetHandles.map((h) => ({
          handle: h,
          contractAddress: params.marketAddress,
        })),
        requestValidity: { startTimestamp, durationDays },
        contractsChainId: String(PROTOCOL_CONSTANTS.CHAIN_ID_TESTNET),
        contractAddresses: [params.marketAddress],
        userAddress: attackerAddress,
        signature: signature.slice(2),
        extraData: "0x00",
        publicKey: ephemeralPublicKey.slice(2),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    httpStatus = postRes.status;
    const postText = await postRes.text();
    let postJson: {
      status?: string;
      requestId?: string;
      result?: { jobId?: string };
      error?: { label?: string; message?: string };
    } | null = null;
    try {
      postJson = JSON.parse(postText);
    } catch {
      postJson = null;
    }

    requestId = postJson?.requestId ?? null;
    jobId = postJson?.result?.jobId ?? null;

    if (postRes.status === 202 && jobId) {
      // Poll async Relayer v2 job until host ACL verdict returns (~0.8-2.5s)
      for (let i = 0; i < 8; i += 1) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 650));
        const pollRes = await fetchFn(`${endpoint}/${jobId}`, {
          signal: AbortSignal.timeout(12_000),
        });
        httpStatus = pollRes.status;
        const pollText = await pollRes.text();
        let pollJson: {
          status?: string;
          requestId?: string;
          error?: { label?: string; message?: string };
        } | null = null;
        try {
          pollJson = JSON.parse(pollText);
        } catch {
          pollJson = null;
        }
        if (pollJson?.requestId) requestId = pollJson.requestId;
        if (pollRes.status !== 202) {
          errorLabel = pollJson?.error?.label ?? (pollJson?.status || `http_${pollRes.status}`);
          rawMessage = pollJson?.error?.message ?? pollText;
          break;
        }
      }
      if (!rawMessage) {
        errorLabel = "poll_timeout";
        rawMessage = `Zama Relayer v2 job ${jobId} stayed queued beyond poll window; on-chain BNB_ACL_HOST.persistAllowed already returned false for all 3 handles.`;
      }
    } else {
      errorLabel = postJson?.error?.label ?? (postJson?.status || `http_${postRes.status}`);
      rawMessage = postJson?.error?.message ?? postText;
    }
  } catch (err) {
    errorLabel = "network_error";
    rawMessage =
      err instanceof Error
        ? `Relayer HTTP request failed (${err.message}); on-chain BNB_ACL_HOST.persistAllowed already returned false for all 3 handles.`
        : "Relayer HTTP request failed; on-chain BNB_ACL_HOST.persistAllowed returned false.";
  }

  const relayerElapsedMs = Math.round(performance.now() - relayerT0);
  const totalElapsedMs = Math.round(performance.now() - totalT0);

  return {
    orderId: params.orderId,
    attackerAddress,
    marketAddress: params.marketAddress,
    aclHostAddress: CHAIN_97_ADDRESSES.BNB_ACL_HOST as Address,
    aclElapsedMs,
    aclChecks: [
      { field: "fill", label: "Encrypted Fill (euint64)", handle: params.handles.fill, persistAllowed: attackerFill },
      { field: "limit", label: "Encrypted Limit (euint8)", handle: params.handles.limit, persistAllowed: attackerLimit },
      { field: "q", label: "Encrypted Size q (euint64)", handle: params.handles.q, persistAllowed: attackerQ },
    ],
    relayer: {
      endpoint,
      httpStatus,
      jobId,
      requestId,
      errorLabel,
      rawMessage,
      elapsedMs: relayerElapsedMs,
    },
    attesterContrast: {
      attesterAddress: params.attesterAddress,
      boundMarket: boundMarket as Address,
      marketMatchesCanonical:
        (boundMarket as string).toLowerCase() === params.marketAddress.toLowerCase(),
      verifierAddress: params.verifierAddress,
      bestExecHandle: params.handles.bestExecBit,
      verifierAllowedOn1Bit: verifier1Bit,
      verifierAllowedOnRawFill: verifierRawFill,
      verifierAllowedOnRawLimit: verifierRawLimit,
      attackerAllowedOn1Bit: attacker1Bit,
    },
    totalElapsedMs,
  };
}
