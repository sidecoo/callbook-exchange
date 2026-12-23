import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  fallback,
  http,
  isAddress,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { bscTestnet } from "viem/chains";
import {
  ACL_HOST_ABI,
  BATCH_STATES,
  CHAIN_97_ADDRESSES,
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

export function getPublicTestnetClient(rpcUrl?: string) {
  const transport = rpcUrl
    ? http(rpcUrl, { timeout: 15_000, retryCount: 2 })
    : fallback([
        http(CHAIN_97_ADDRESSES.FALLBACK_RPC_URL, { timeout: 15_000, retryCount: 1 }),
        http(CHAIN_97_ADDRESSES.RPC_URL, { timeout: 15_000, retryCount: 1 }),
      ]);
  return createPublicClient({
    chain: bscTestnet,
    transport,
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
  rpcUrl: string = CHAIN_97_ADDRESSES.RPC_URL
): Promise<LiveMarketSnapshot> {
  const client = getPublicTestnetClient(rpcUrl);
  const [currentBatch, latestSettled, nOrders] = await Promise.all([
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "current" }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "latestSettled" }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "nOrders" }),
  ]);

  const [infoTuple, priceGrid, countsTuple] = await Promise.all([
    client.readContract({
      address: marketAddress,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "info",
      args: [currentBatch],
    }),
    client.readContract({
      address: marketAddress,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "prices",
      args: [currentBatch],
    }),
    client.readContract({
      address: marketAddress,
      abi: TWO_SIDED_MARKET_ABI,
      functionName: "counts",
      args: [currentBatch],
    }),
  ]);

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
 * directly against BNB_ACL_HOST (time-bounded, revocable institutional compliance delegation).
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
  const client = getPublicTestnetClient(rpcUrl);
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
  rpcUrl?: string
): Promise<{
  currentBatch: number;
  totalOrders: number;
  demoOrders: number;
  externalOrders: number;
}> {
  const client = getPublicTestnetClient(rpcUrl);
  const [currentBatch, totalOrdersBig] = await Promise.all([
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "current" }),
    client.readContract({ address: marketAddress, abi: TWO_SIDED_MARKET_ABI, functionName: "nOrders" }),
  ]);
  const totalOrders = Number(totalOrdersBig);
  const demoSet = new Set(demoAddresses.map((a) => a.toLowerCase()));
  let demoOrders = 0;
  let externalOrders = 0;

  // Query on-chain receipt(i).owner in bounded batches so attribution never relies on hardcoded offsets.
  const CHUNK = 12;
  for (let start = 0; start < totalOrders; start += CHUNK) {
    const end = Math.min(totalOrders, start + CHUNK);
    const ids = Array.from({ length: end - start }, (_, idx) => BigInt(start + idx));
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
      if (demoSet.has(r.owner.toLowerCase())) {
        demoOrders += 1;
      } else {
        externalOrders += 1;
      }
    }
  }

  return {
    currentBatch: Number(currentBatch),
    totalOrders,
    demoOrders,
    externalOrders,
  };
}
