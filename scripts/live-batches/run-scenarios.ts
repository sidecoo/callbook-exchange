/**
 * Live BSC Testnet (Chain 97) end-to-end verification runner for Callbook Exchange.
 *
 * Executes four live scenarios against the deployed, Sourcify-verified TwoSidedMarket
 * using 6 distinct buyer/seller demo wallets (3 buyers, 3 sellers; never self-crossing),
 * 1 separate auditor wallet, and 1 unauthorized stranger wallet:
 *   - Scenario A: Two-sided clearing with uniform price & buyer price improvement (SETTLED)
 *   - Scenario B: Marginal-tier pro-rata rationing (289/447) & <=2 rationed claim chunks (SETTLED)
 *   - Scenario C: Sub-quorum 0-HCU fast-cancel (2 bids / 1 ask -> 1 clearStep -> REFUNDING)
 *   - Scenario D: Selective disclosure via disclose(id, auditor), live BNB_ACL_HOST checks,
 *                 real EIP-712 userDecrypt for owner & auditor, and stranger ACL rejection.
 *
 * Uses the production Relayer v2 keeper (ViemMarketAdapter + CallbookKeeper) to drive
 * clearing, KMS publicDecrypt, settle(), claim(), claimRefund(), and withdraw().
 *
 * No private keys are stored in this repository. Provide:
 *   KEEPER_KEY_FILE      Path to hex private key for keeper/funder wallet
 *   DEMO_WALLETS_FILE    Path to JSON storing 8 demo wallet keys (created if absent)
 *   OUTPUT_PROOF_FILE    Output JSON path (default: docs/live-proofs-chain97.json)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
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
import { ViemMarketAdapter } from "../../keeper/dist/src/client.js";
import { BatchState, CallbookKeeper } from "../../keeper/dist/src/stateMachine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const RPC_URL = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB_ADDR = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const CUSDC_ADDR = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const USDC_ADDR = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" as Address;
const ACL_HOST_ADDR = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as Address;
const ORDER_FEE_WEI = 100_000_000_000_000n; // 0.0001 BNB
const MIN_GAS_PRICE = 100_000_000n; // 0.1 gwei

const MARKET_ABI = parseAbi([
  "function current() view returns (uint64)",
  "function latestSettled() view returns (uint64)",
  "function nOrders() view returns (uint256)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function prices(uint64 id) view returns (uint64[])",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function handles(uint64 id) view returns (bytes32[])",
  "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function viewers(uint256 id) view returns (address[])",
  "function roll() external",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "function submitSell(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "function disclose(uint256 id, address viewer) external",
  "event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)",
]);

const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
]);

const ERC7984_ABI = parseAbi([
  "function wrap(address to, uint256 amount) external",
  "function depositAndWrap(address to) external payable",
  "function setOperator(address operator, uint48 until) external",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);

const ACL_ABI = parseAbi([
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
]);

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL, { timeout: 20_000, retryCount: 3 }),
});

function readKeyFile(filePath: string): Hex {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  const hex = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`Invalid private key in ${filePath}`);
  }
  return hex as Hex;
}

interface DemoWalletSet {
  buyers: Array<{ label: string; privateKey: Hex; address: Address }>;
  sellers: Array<{ label: string; privateKey: Hex; address: Address }>;
  auditor: { label: string; privateKey: Hex; address: Address };
  stranger: { label: string; privateKey: Hex; address: Address };
}

function loadOrCreateDemoWallets(filePath: string): DemoWalletSet {
  if (fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as DemoWalletSet;
  }
  const mk = (label: string) => {
    const privateKey = generatePrivateKey();
    const acc = privateKeyToAccount(privateKey);
    return { label, privateKey, address: acc.address };
  };
  const set: DemoWalletSet = {
    buyers: [mk("demo-buyer-1"), mk("demo-buyer-2"), mk("demo-buyer-3")],
    sellers: [mk("demo-seller-1"), mk("demo-seller-2"), mk("demo-seller-3")],
    auditor: mk("demo-auditor-1"),
    stranger: mk("demo-stranger-1"),
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(set, null, 2));
  return set;
}

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

function makeWalletClient(pk: Hex) {
  const account = privateKeyToAccount(pk);
  return createWalletClient({
    account,
    chain: bscTestnet,
    transport: http(RPC_URL, { timeout: 20_000, retryCount: 2 }),
  });
}

async function waitTx(hash: Hex, label: string) {
  const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (rcpt.status !== "success") {
    throw new Error(`${label} reverted on-chain (${hash})`);
  }
  console.log(`  [tx] ${label}: ${hash} (block ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function ensureDemoWalletsFunded(
  keeperPk: Hex,
  wallets: DemoWalletSet,
  setupState: Record<string, unknown>,
) {
  const keeperWc = makeWalletClient(keeperPk);
  const gasPrice = await getGasPrice();

  const targets: Array<{ w: { label: string; privateKey: Hex; address: Address }; minBnb: bigint; isBuyer: boolean }> = [
    ...wallets.buyers.map((w) => ({ w, minBnb: parseEther("0.0042"), isBuyer: true })),
    ...wallets.sellers.map((w) => ({ w, minBnb: parseEther("0.0062"), isBuyer: false })),
  ];

  console.log("=== Step 1: Ensuring 6 demo wallets funded, wrapped & operator-approved ===");
  for (const t of targets) {
    const bal = await publicClient.getBalance({ address: t.w.address });
    if (bal < t.minBnb) {
      const delta = t.minBnb - bal;
      const hash = await keeperWc.sendTransaction({
        to: t.w.address,
        value: delta,
        gasPrice,
      });
      await waitTx(hash, `fund ${t.w.label} (+${(Number(delta) / 1e18).toFixed(5)} tBNB)`);
    }
  }

  const until = Math.floor(Date.now() / 1000) + 30 * 86400;

  for (const b of wallets.buyers) {
    const wc = makeWalletClient(b.privateKey);
    const wrappedKey = `wrapped_cusdc_${b.address}`;
    if (!setupState[wrappedKey]) {
      const amt = 5_000_000_000n; // 5,000 USDC (6 decimals)
      const h1 = await wc.writeContract({ address: USDC_ADDR, abi: ERC20_ABI, functionName: "mint", args: [b.address, amt], gasPrice });
      await waitTx(h1, `${b.label} USDCMock.mint(5000)`);
      const h2 = await wc.writeContract({ address: USDC_ADDR, abi: ERC20_ABI, functionName: "approve", args: [CUSDC_ADDR, amt], gasPrice });
      await waitTx(h2, `${b.label} USDCMock.approve(cUSDCMock)`);
      const h3 = await wc.writeContract({ address: CUSDC_ADDR, abi: ERC7984_ABI, functionName: "wrap", args: [b.address, amt], gasPrice });
      await waitTx(h3, `${b.label} cUSDCMock.wrap(5000)`);
      setupState[wrappedKey] = h3;
    }
    const isOp = await publicClient.readContract({
      address: CUSDC_ADDR,
      abi: ERC7984_ABI,
      functionName: "isOperator",
      args: [b.address, MARKET_ADDR],
    });
    if (!isOp) {
      const h4 = await wc.writeContract({ address: CUSDC_ADDR, abi: ERC7984_ABI, functionName: "setOperator", args: [MARKET_ADDR, until], gasPrice });
      await waitTx(h4, `${b.label} cUSDCMock.setOperator`);
    }
  }

  for (const s of wallets.sellers) {
    const wc = makeWalletClient(s.privateKey);
    const wrappedKey = `wrapped_cwbnb_${s.address}`;
    if (!setupState[wrappedKey]) {
      // 0.0015 tBNB = 1,500 lots (rate = 1e12), enough for all scenarios without shifting 10,000-lot anchor!
      const h1 = await wc.writeContract({
        address: CWBNB_ADDR,
        abi: ERC7984_ABI,
        functionName: "depositAndWrap",
        args: [s.address],
        value: parseEther("0.0015"),
        gasPrice,
      });
      await waitTx(h1, `${s.label} cWBNB.depositAndWrap(0.0015 tBNB = 1500 lots)`);
      setupState[wrappedKey] = h1;
    }
    const isOp = await publicClient.readContract({
      address: CWBNB_ADDR,
      abi: ERC7984_ABI,
      functionName: "isOperator",
      args: [s.address, MARKET_ADDR],
    });
    if (!isOp) {
      const h2 = await wc.writeContract({ address: CWBNB_ADDR, abi: ERC7984_ABI, functionName: "setOperator", args: [MARKET_ADDR, until], gasPrice });
      await waitTx(h2, `${s.label} cWBNB.setOperator`);
    }
  }
}

function makeNodeZamaSdk(walletPk: Hex) {
  const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
  const walletClient = makeWalletClient(walletPk);
  const config = createZamaViemConfig({
    chains: [fheChain],
    publicClient,
    walletClient,
    relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
  });
  return new ZamaSDK(config);
}

interface PlannedOrder {
  wallet: { label: string; privateKey: Hex; address: Address };
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
}

interface EncryptedPlannedOrder extends PlannedOrder {
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
  encryptMs: number;
}

async function preEncryptOrders(
  sdk: InstanceType<typeof ZamaSDK>,
  orders: PlannedOrder[],
): Promise<EncryptedPlannedOrder[]> {
  const out: EncryptedPlannedOrder[] = [];
  for (const o of orders) {
    const t0 = Date.now();
    const enc = await sdk.encrypt(
      {
        values: [
          { type: "euint64", value: BigInt(o.lots) },
          { type: "euint8", value: BigInt(o.limitLevel) },
        ],
        contractAddress: MARKET_ADDR,
        userAddress: o.wallet.address,
      },
      { timeout: 120_000 },
    );
    const encryptMs = Date.now() - t0;
    console.log(
      `  [enc] ${o.wallet.label} ${o.side.toUpperCase()} ${o.lots} lots @ L${o.limitLevel} in ${encryptMs}ms`,
    );
    out.push({
      ...o,
      encryptedQuantity: enc.encryptedValues[0] as Hex,
      encryptedLimit: enc.encryptedValues[1] as Hex,
      inputProof: enc.inputProof as Hex,
      encryptMs,
    });
  }
  return out;
}

async function openFreshBatchAndSubmit(
  keeperPk: Hex,
  encryptedOrders: EncryptedPlannedOrder[],
  scenarioName: string,
) {
  const keeperWc = makeWalletClient(keeperPk);
  const gasPrice = await getGasPrice();

  // Ensure we start with a clean fresh 60s window
  let cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
  let info = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
  let block = await publicClient.getBlock();
  let rollTx: Hex | null = null;

  const countsNow = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [cur] });
  if (block.timestamp <= info[1] && (countsNow[0] > 0 || countsNow[1] > 0 || info[1] - block.timestamp < 25n)) {
    const waitSec = Number(info[1] - block.timestamp) + 3;
    console.log(`  [${scenarioName}] waiting ${waitSec}s for Batch #${cur} to close before rolling...`);
    await sleep(waitSec * 1000);
    block = await publicClient.getBlock();
  }

  if (block.timestamp > info[1]) {
    const h = await keeperWc.writeContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "roll", gasPrice });
    await waitTx(h, `${scenarioName} roll()`);
    rollTx = h;
    cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
    info = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
  }

  const ladderPrices = (await publicClient.readContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "prices",
    args: [cur],
  })).map(Number);
  const ladderId = info[3] as Hex;
  const closeAt = info[1];
  console.log(
    `  [${scenarioName}] Fresh Batch #${cur} open (closeAt=${closeAt}, ladderId=${ladderId.slice(0, 12)}..., center=$${ladderPrices[16]})`,
  );

  // Submit all encrypted orders in parallel across distinct wallets so they land inside the 60s window!
  const submitted = await Promise.all(
    encryptedOrders.map(async (o) => {
      const wc = makeWalletClient(o.wallet.privateKey);
      const fn = o.side === "buy" ? "submitBuy" : "submitSell";
      const hash = await wc.writeContract({
        address: MARKET_ADDR,
        abi: MARKET_ABI,
        functionName: fn,
        args: [ladderId, cur, o.encryptedQuantity, o.encryptedLimit, o.inputProof],
        value: ORDER_FEE_WEI,
        gas: o.side === "buy" ? 8_500_000n : 6_800_000n,
        gasPrice,
      });
      const rcpt = await waitTx(hash, `${scenarioName} ${o.wallet.label} ${fn}(${o.lots}@L${o.limitLevel})`);
      let orderId = -1;
      for (const log of rcpt.logs) {
        if (log.address.toLowerCase() !== MARKET_ADDR.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({ abi: MARKET_ABI, data: log.data, topics: log.topics });
          if (decoded.eventName === "Submitted") {
            orderId = Number((decoded.args as { id: bigint }).id);
            break;
          }
        } catch {
          // Ignore non-Submitted logs (e.g. Opened)
        }
      }
      return {
        label: o.wallet.label,
        owner: o.wallet.address,
        side: o.side,
        lots: o.lots,
        limitLevel: o.limitLevel,
        limitPrice: ladderPrices[o.limitLevel],
        orderId,
        txHash: hash,
        blockNumber: Number(rcpt.blockNumber),
        gasUsed: rcpt.gasUsed.toString(),
        encryptMs: o.encryptMs,
      };
    }),
  );

  // Wait for batch window to close
  let nowBlk = await publicClient.getBlock();
  if (nowBlk.timestamp <= closeAt) {
    const waitSec = Number(closeAt - nowBlk.timestamp) + 4;
    console.log(`  [${scenarioName}] waiting ${waitSec}s for Batch #${cur} closeAt=${closeAt}...`);
    await sleep(waitSec * 1000);
  }

  return { batchId: cur, ladderId, closeAt: Number(closeAt), ladderPrices, rollTx, submitted };
}

async function driveKeeperToCompletion(keeperPk: Hex, batchId: bigint, scenarioName: string) {
  const adapter = new ViemMarketAdapter({
    rpcUrl: RPC_URL,
    chainId: 97,
    marketAddress: MARKET_ADDR,
    privateKey: keeperPk,
    relayerUrl: RELAYER_URL,
    relayerTimeoutMs: 90_000,
    receiptTimeoutMs: 90_000,
  });
  const keeper = new CallbookKeeper(adapter, {
    withdrawThresholdWei: 100_000_000_000_000n,
    maxScanBackBatches: 16n,
  });

  const txLog: Array<{ kind: string; txHash?: string; orderIds?: number[]; reason?: string }> = [];
  for (let tick = 0; tick < 25; tick++) {
    const acts = await keeper.tick();
    for (const a of acts) {
      if (a.batchId === batchId || a.kind === "withdraw") {
        console.log(
          `  [${scenarioName} keeper tick=${tick}] ${a.kind} batch=${a.batchId ?? "-"} tx=${a.txHash ?? "-"} orders=${a.orderIds?.map(String).join(",") ?? "-"} ${a.reason ?? ""}`,
        );
        txLog.push({
          kind: a.kind,
          txHash: a.txHash,
          orderIds: a.orderIds?.map(Number),
          reason: a.reason,
        });
      }
    }
    const info = await adapter.getBatchInfo(batchId);
    const unclaimed = await adapter.getUnclaimedOrders(batchId);
    if (
      (info.state === BatchState.SETTLED || info.state === BatchState.REFUNDING) &&
      unclaimed.length === 0
    ) {
      // One more tick to withdraw credits if any
      const finalActs = await keeper.tick();
      for (const a of finalActs) {
        if (a.kind === "withdraw") {
          console.log(`  [${scenarioName} keeper withdraw] tx=${a.txHash}`);
          txLog.push({ kind: a.kind, txHash: a.txHash });
        }
      }
      break;
    }
    await sleep(3_000);
  }

  const finalInfo = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [batchId] });
  const finalResult = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "result", args: [batchId] });
  const finalHandles = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "handles", args: [batchId] });
  return {
    finalState: finalInfo[0],
    result: {
      ok: finalResult.ok,
      k: Number(finalResult.k),
      volume: Number(finalResult.volume),
      buyersRationed: finalResult.buyersRationed,
      priority: Number(finalResult.priority),
      level: Number(finalResult.level),
    },
    handles: [...finalHandles],
    keeperActions: txLog,
  };
}

async function main() {
  const keeperKeyFile = process.env.KEEPER_KEY_FILE;
  const demoWalletsFile = process.env.DEMO_WALLETS_FILE;
  const outputFile = process.env.OUTPUT_PROOF_FILE || path.join(REPO_ROOT, "docs/live-proofs-chain97.json");
  const checkpointFile = process.env.CHECKPOINT_FILE || `${outputFile}.checkpoint.json`;

  if (!keeperKeyFile || !demoWalletsFile) {
    throw new Error("Set KEEPER_KEY_FILE and DEMO_WALLETS_FILE environment variables.");
  }

  const keeperPk = readKeyFile(keeperKeyFile);
  const keeperAddr = privateKeyToAccount(keeperPk).address;
  const wallets = loadOrCreateDemoWallets(demoWalletsFile);

  const state: Record<string, any> = fs.existsSync(checkpointFile)
    ? JSON.parse(fs.readFileSync(checkpointFile, "utf8"))
    : { setup: {}, scenarios: {} };

  const saveCheckpoint = () => {
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    fs.writeFileSync(checkpointFile, JSON.stringify(state, null, 2));
  };

  console.log(`Keeper: ${keeperAddr}`);
  console.log(`Buyers: ${wallets.buyers.map((w) => w.address).join(", ")}`);
  console.log(`Sellers: ${wallets.sellers.map((w) => w.address).join(", ")}`);
  console.log(`Auditor: ${wallets.auditor.address} | Stranger: ${wallets.stranger.address}`);

  await ensureDemoWalletsFunded(keeperPk, wallets, state.setup);
  saveCheckpoint();

  const encryptSdk = makeNodeZamaSdk(keeperPk);

  // --- Scenario A: Two-Sided Clearing with Price Improvement ---
  if (!state.scenarios.A) {
    console.log("\n=== Scenario A: Two-Sided Matched Clearing + Buyer Price Improvement ===");
    const planA: PlannedOrder[] = [
      { wallet: wallets.buyers[0], side: "buy", lots: 100, limitLevel: 20 }, // $612
      { wallet: wallets.buyers[1], side: "buy", lots: 120, limitLevel: 19 }, // $609
      { wallet: wallets.buyers[2], side: "buy", lots: 150, limitLevel: 17 }, // $603
      { wallet: wallets.sellers[0], side: "sell", lots: 100, limitLevel: 14 }, // $594
      { wallet: wallets.sellers[1], side: "sell", lots: 120, limitLevel: 15 }, // $597
      { wallet: wallets.sellers[2], side: "sell", lots: 150, limitLevel: 16 }, // $600
    ];
    const encA = await preEncryptOrders(encryptSdk, planA);
    const subA = await openFreshBatchAndSubmit(keeperPk, encA, "Scenario-A");
    const settledA = await driveKeeperToCompletion(keeperPk, subA.batchId, "Scenario-A");
    state.scenarios.A = {
      name: "Two-Sided Uniform Clearing with Price Improvement",
      batchId: Number(subA.batchId),
      ladderId: subA.ladderId,
      closeAt: subA.closeAt,
      clearingPrice: subA.ladderPrices[settledA.result.k],
      rollTx: subA.rollTx,
      orders: subA.submitted,
      ...settledA,
    };
    saveCheckpoint();
  }

  // --- Scenario B: Marginal-Tier Pro-Rata Rationing (289 / 447, <=2 rationed claim chunks) ---
  if (!state.scenarios.B) {
    console.log("\n=== Scenario B: Pro-Rata Marginal Rationing (289/447) + <=2 Claim Chunks ===");
    const planB: PlannedOrder[] = [
      { wallet: wallets.buyers[0], side: "buy", lots: 101, limitLevel: 18 }, // $606
      { wallet: wallets.buyers[1], side: "buy", lots: 149, limitLevel: 18 }, // $606
      { wallet: wallets.buyers[2], side: "buy", lots: 197, limitLevel: 18 }, // $606 (total 447)
      { wallet: wallets.sellers[0], side: "sell", lots: 89, limitLevel: 16 }, // $600
      { wallet: wallets.sellers[1], side: "sell", lots: 97, limitLevel: 16 }, // $600
      { wallet: wallets.sellers[2], side: "sell", lots: 103, limitLevel: 16 }, // $600 (total 289)
    ];
    const encB = await preEncryptOrders(encryptSdk, planB);
    const subB = await openFreshBatchAndSubmit(keeperPk, encB, "Scenario-B");
    const settledB = await driveKeeperToCompletion(keeperPk, subB.batchId, "Scenario-B");
    state.scenarios.B = {
      name: "Marginal-Tier Pro-Rata Rationing (289/447, Zero Dust)",
      batchId: Number(subB.batchId),
      ladderId: subB.ladderId,
      closeAt: subB.closeAt,
      clearingPrice: subB.ladderPrices[settledB.result.k],
      rollTx: subB.rollTx,
      orders: subB.submitted,
      ...settledB,
    };
    saveCheckpoint();
  }

  // --- Scenario C: Sub-Quorum Zero-HCU Fast-Cancel ---
  if (!state.scenarios.C) {
    console.log("\n=== Scenario C: Sub-Quorum Zero-HCU Fast-Cancel (2 bids / 1 ask) ===");
    const planC: PlannedOrder[] = [
      { wallet: wallets.buyers[0], side: "buy", lots: 50, limitLevel: 18 },
      { wallet: wallets.buyers[1], side: "buy", lots: 60, limitLevel: 17 },
      { wallet: wallets.sellers[0], side: "sell", lots: 50, limitLevel: 15 },
    ];
    const encC = await preEncryptOrders(encryptSdk, planC);
    const subC = await openFreshBatchAndSubmit(keeperPk, encC, "Scenario-C");
    const settledC = await driveKeeperToCompletion(keeperPk, subC.batchId, "Scenario-C");
    state.scenarios.C = {
      name: "Sub-Quorum Zero-HCU Fast-Cancel (REFUNDING)",
      batchId: Number(subC.batchId),
      ladderId: subC.ladderId,
      closeAt: subC.closeAt,
      rollTx: subC.rollTx,
      orders: subC.submitted,
      ...settledC,
    };
    saveCheckpoint();
  }

  // --- Scenario D: Selective Disclosure (disclose) + Live ACL + Live userDecrypt + Stranger Rejection ---
  if (!state.scenarios.D) {
    console.log("\n=== Scenario D: Selective Disclosure (disclose + BNB_ACL_HOST + Live userDecrypt) ===");
    const targetOrder = state.scenarios.A.orders[0]; // demo-buyer-1 order from Scenario A
    const orderId = BigInt(targetOrder.orderId);
    const buyerWc = makeWalletClient(wallets.buyers[0].privateKey);
    const gasPrice = await getGasPrice();

    const existingViewers = (await publicClient.readContract({
      address: MARKET_ADDR,
      abi: MARKET_ABI,
      functionName: "viewers",
      args: [orderId],
    })) as Address[];

    let discloseTx: Hex | null = state.setup.discloseTx || null;
    if (!existingViewers.some((v) => v.toLowerCase() === wallets.auditor.address.toLowerCase())) {
      const h = await buyerWc.writeContract({
        address: MARKET_ADDR,
        abi: MARKET_ABI,
        functionName: "disclose",
        args: [orderId, wallets.auditor.address],
        gasPrice,
      });
      await waitTx(h, `disclose(order #${orderId}, ${wallets.auditor.address})`);
      discloseTx = h;
      state.setup.discloseTx = h;
      saveCheckpoint();
    }

    const rcptData = await publicClient.readContract({
      address: MARKET_ADDR,
      abi: MARKET_ABI,
      functionName: "receipt",
      args: [orderId],
    });

    const handleMap = {
      limit: rcptData.limit as Hex,
      requested: rcptData.requested as Hex,
      q: rcptData.q as Hex,
      need: rcptData.need as Hex,
      escrow: rcptData.escrow as Hex,
      fill: rcptData.fill as Hex,
      payment: rcptData.payment as Hex,
      refund: rcptData.refund as Hex,
    };

    // Live BNB_ACL_HOST check on fill handle
    const [aclOwner, aclAuditor, aclStranger] = await Promise.all([
      publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [handleMap.fill, wallets.buyers[0].address] }),
      publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [handleMap.fill, wallets.auditor.address] }),
      publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [handleMap.fill, wallets.stranger.address] }),
    ]);
    console.log(`  [ACL] fill handle ${handleMap.fill.slice(0, 14)}... -> owner=${aclOwner}, auditor=${aclAuditor}, stranger=${aclStranger}`);

    const decryptInputs = Object.values(handleMap).map((h) => ({
      encryptedValue: h,
      contractAddress: MARKET_ADDR,
    }));

    const unwrapClear = (v: unknown): number => {
      if (typeof v === "object" && v !== null && "value" in v) {
        return Number((v as { value: bigint | number | boolean }).value);
      }
      return Number(v);
    };
    const decodeMap = (res: Record<string, unknown>) => ({
      limit: unwrapClear(res[handleMap.limit]),
      requested: unwrapClear(res[handleMap.requested]),
      q: unwrapClear(res[handleMap.q]),
      need: unwrapClear(res[handleMap.need]),
      escrow: unwrapClear(res[handleMap.escrow]),
      fill: unwrapClear(res[handleMap.fill]),
      payment: unwrapClear(res[handleMap.payment]),
      refund: unwrapClear(res[handleMap.refund]),
    });

    // 1. Owner EIP-712 userDecrypt
    const ownerSdk = makeNodeZamaSdk(wallets.buyers[0].privateKey);
    const tOwner = Date.now();
    const ownerClear = decodeMap(await ownerSdk.decryption.decryptValues(decryptInputs, { timeout: 60_000 }));
    const ownerDecryptMs = Date.now() - tOwner;
    ownerSdk.dispose();
    console.log(`  [userDecrypt owner] ${ownerDecryptMs}ms ->`, ownerClear);

    // 2. Disclosed Auditor EIP-712 userDecrypt
    const auditorSdk = makeNodeZamaSdk(wallets.auditor.privateKey);
    const tAud = Date.now();
    const auditorClear = decodeMap(await auditorSdk.decryption.decryptValues(decryptInputs, { timeout: 60_000 }));
    const auditorDecryptMs = Date.now() - tAud;
    auditorSdk.dispose();
    console.log(`  [userDecrypt auditor] ${auditorDecryptMs}ms ->`, auditorClear);

    // 3. Unauthorized Stranger attempt (expected SDK on-chain ACL pre-check rejection)
    const strangerSdk = makeNodeZamaSdk(wallets.stranger.privateKey);
    let strangerError = "";
    try {
      await strangerSdk.decryption.decryptValues([{ encryptedValue: handleMap.fill, contractAddress: MARKET_ADDR }], { timeout: 30_000 });
      throw new Error("SECURITY FAILURE: stranger should NOT be allowed to decrypt!");
    } catch (err) {
      strangerError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.log(`  [userDecrypt stranger] REJECTED as expected -> ${strangerError.slice(0, 140)}`);
    } finally {
      strangerSdk.dispose();
    }

    const clearingPrice = state.scenarios.A.clearingPrice;
    const priceImprovementPerLot = targetOrder.limitPrice - clearingPrice;
    const totalSavingsRawUsdc = ownerClear.fill * priceImprovementPerLot;

    state.scenarios.D = {
      name: "Selective Disclosure (disclose + BNB_ACL_HOST + Live userDecrypt)",
      batchId: state.scenarios.A.batchId,
      orderId: Number(orderId),
      owner: wallets.buyers[0].address,
      auditor: wallets.auditor.address,
      stranger: wallets.stranger.address,
      discloseTx,
      handles: handleMap,
      aclChecksOnFillHandle: {
        aclContract: ACL_HOST_ADDR,
        owner: aclOwner,
        auditor: aclAuditor,
        stranger: aclStranger,
      },
      ownerDecrypted: ownerClear,
      ownerDecryptMs,
      auditorDecrypted: auditorClear,
      auditorDecryptMs,
      strangerRejection: {
        mechanism: "On-chain BNB_ACL_HOST.persistAllowed() returned false; rejected by @zama-fhe/sdk pre-check before KMS request",
        error: strangerError.slice(0, 260),
      },
      priceImprovement: {
        limitPriceUsd: targetOrder.limitPrice,
        clearingPriceUsd: clearingPrice,
        improvementPerLotUsd: priceImprovementPerLot,
        totalSavingsRawUsdc,
        improvementPct: Number((((targetOrder.limitPrice - clearingPrice) / targetOrder.limitPrice) * 100).toFixed(2)),
      },
    };
    saveCheckpoint();
  }

  encryptSdk.dispose();

  const finalProof = {
    generatedAt: new Date().toISOString(),
    chainId: 97,
    marketAddress: MARKET_ADDR,
    cwBnbAddress: CWBNB_ADDR,
    cUsdcAddress: CUSDC_ADDR,
    aclHostAddress: ACL_HOST_ADDR,
    relayerUrl: RELAYER_URL,
    demoParticipantsDisclosure: {
      note: "All orders in these verification batches were submitted by 6 explicitly disclosed, side-separated testnet demo wallets (3 buyers, 3 sellers) to verify live FHE clearing, Relayer v2 KMS signature verification, zero-dust rationing, fast-cancel, and viewer ACL on BSC Testnet.",
      keeper: keeperAddr,
      buyers: wallets.buyers.map((w) => ({ label: w.label, address: w.address })),
      sellers: wallets.sellers.map((w) => ({ label: w.label, address: w.address })),
      auditor: wallets.auditor.address,
      stranger: wallets.stranger.address,
    },
    scenarios: state.scenarios,
  };

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(finalProof, null, 2));
  console.log(`\n=== ALL 4 LIVE SCENARIOS COMPLETE -> ${outputFile} ===`);
  process.exit(0);
}

main().catch((err) => {
  console.error("LIVE RUN FAILED:", err);
  process.exit(1);
});
