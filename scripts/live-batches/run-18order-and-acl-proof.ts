/**
 * Live BSC Testnet (Chain 97) v3 Verification Runner for Callbook Exchange:
 *   - Scenario F: 18-order multi-tick, multi-chunk batch stress test using the 6
 *     explicitly disclosed side-separated demo wallets (3 buyers x 3 orders, 3 sellers x 3 orders)
 *     in a single 60-second batch, settled autonomously by the 24/7 keeper with O(1) 6-step clearing
 *     and HCU-safe multi-chunk claims (<=6 full side, <=2 rationed side).
 *   - Scenario G: Revocable, time-bounded IACL user-decryption delegation lifecycle directly on
 *     Zama's official BNB_ACL_HOST (delegateForUserDecryption -> verify -> revokeDelegationForUserDecryption -> verify).
 *
 * No private keys are stored in this repository. Provide:
 *   DEMO_WALLETS_FILE    Path to JSON storing the 6 disclosed demo wallets + auditor
 *   OUTPUT_PROOF_FILE    Output JSON path (default: docs/live-v3-proofs-chain97.json)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  formatEther,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "../../apps/web/node_modules/viem/_esm/index.js";
import { privateKeyToAccount } from "../../apps/web/node_modules/viem/_esm/accounts/index.js";
import { bscTestnet } from "../../apps/web/node_modules/viem/_esm/chains/index.js";
import { ZamaSDK } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/index.js";
import { bscTestnet as fheBscTestnet } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/chains/index.js";
import { createConfig as createZamaViemConfig } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/viem/index.js";
import { node as nodeRelayer } from "../../apps/web/node_modules/@zama-fhe/sdk/dist/esm/node/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const RPC_URL = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB_ADDR = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const CUSDC_ADDR = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const ACL_HOST_ADDR = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as Address;
const REGISTRY_ADDR = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43" as Address;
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
  "function roll() external",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "function submitSell(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)",
  "event Advanced(uint64 indexed batch, uint8 state, uint8 phase, uint8 cursor)",
  "event Claimed(uint256 indexed id, bool refundOnly)",
]);

const ERC7984_ABI = parseAbi([
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);

const ACL_ABI = parseAbi([
  "function delegateForUserDecryption(address delegate, address contractAddress, uint64 expirationDate) external",
  "function revokeDelegationForUserDecryption(address delegate, address contractAddress) external",
  "function getUserDecryptionDelegationExpirationDate(address delegator, address delegate, address contractAddress) view returns (uint64)",
  "function isHandleDelegatedForUserDecryption(address delegator, address delegate, address contractAddress, bytes32 handle) view returns (bool)",
]);

const REGISTRY_ABI = parseAbi([
  "function isConfidentialTokenValid(address confidentialToken) view returns (bool)",
]);

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL, { timeout: 20_000, retryCount: 3 }),
});

interface WalletEntry {
  label: string;
  privateKey: Hex;
  address: Address;
}

interface DemoWalletSet {
  buyers: WalletEntry[];
  sellers: WalletEntry[];
  auditor: WalletEntry;
  stranger: WalletEntry;
}

function makeWalletClient(pk: Hex) {
  return createWalletClient({
    account: privateKeyToAccount(pk),
    chain: bscTestnet,
    transport: http(RPC_URL, { timeout: 20_000, retryCount: 2 }),
  });
}

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitTx(hash: Hex, label: string) {
  const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rcpt.status !== "success") {
    throw new Error(`${label} reverted on-chain (${hash})`);
  }
  console.log(`  [tx] ${label}: ${hash} (block ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

interface PlannedOrder {
  wallet: WalletEntry;
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
}

interface EncryptedOrder extends PlannedOrder {
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
  encryptMs: number;
}

async function main() {
  const demoWalletsFile = process.env.DEMO_WALLETS_FILE;
  const outputFile = process.env.OUTPUT_PROOF_FILE || path.join(REPO_ROOT, "docs/live-v3-proofs-chain97.json");
  if (!demoWalletsFile || !fs.existsSync(demoWalletsFile)) {
    throw new Error("DEMO_WALLETS_FILE env var is required.");
  }

  const wallets = JSON.parse(fs.readFileSync(demoWalletsFile, "utf8")) as DemoWalletSet;
  const allSix = [...wallets.buyers, ...wallets.sellers];

  console.log("=== Pre-Flight Checks (Balances, Operators, Wrapper Registry) ===");
  for (const w of allSix) {
    const bal = await publicClient.getBalance({ address: w.address });
    const isBuyer = w.label.includes("buyer");
    const op = await publicClient.readContract({
      address: isBuyer ? CUSDC_ADDR : CWBNB_ADDR,
      abi: ERC7984_ABI,
      functionName: "isOperator",
      args: [w.address, MARKET_ADDR],
    });
    console.log(`  ${w.label.padEnd(14)} ${w.address} bal=${formatEther(bal)} tBNB op=${op}`);
    if (!op) throw new Error(`${w.label} operator not active!`);
  }

  const [cUsdcRegistered, cWbnbRegistered] = await Promise.all([
    publicClient.readContract({ address: REGISTRY_ADDR, abi: REGISTRY_ABI, functionName: "isConfidentialTokenValid", args: [CUSDC_ADDR] }),
    publicClient.readContract({ address: REGISTRY_ADDR, abi: REGISTRY_ABI, functionName: "isConfidentialTokenValid", args: [CWBNB_ADDR] }),
  ]);
  console.log(`  WrapperRegistry (${REGISTRY_ADDR}): cUSDCMock=${cUsdcRegistered}, cWBNB=${cWbnbRegistered}`);

  // === Scenario G: Revocable IACL Delegation Lifecycle ===
  console.log("\n=== Scenario G: Revocable IACL Delegation Lifecycle on BNB_ACL_HOST ===");
  const delegator = wallets.buyers[0];
  const delegate = wallets.auditor;
  const delegatorWc = makeWalletClient(delegator.privateKey);
  const gasPrice0 = await getGasPrice();

  const balHandle = await publicClient.readContract({
    address: CUSDC_ADDR,
    abi: ERC7984_ABI,
    functionName: "confidentialBalanceOf",
    args: [delegator.address],
  });
  const nowSec = Math.floor(Date.now() / 1000);
  const expirationDate = BigInt(nowSec + 86_400); // 24 hours

  const delegateTx = await delegatorWc.writeContract({
    address: ACL_HOST_ADDR,
    abi: ACL_ABI,
    functionName: "delegateForUserDecryption",
    args: [delegate.address, CUSDC_ADDR, expirationDate],
    gasPrice: gasPrice0,
  });
  const delegateRcpt = await waitTx(delegateTx, `delegateForUserDecryption(${delegate.address}, cUSDCMock, +24h)`);

  const [expAfterDelegate, handleDelegatedAfterGrant] = await Promise.all([
    publicClient.readContract({
      address: ACL_HOST_ADDR,
      abi: ACL_ABI,
      functionName: "getUserDecryptionDelegationExpirationDate",
      args: [delegator.address, delegate.address, CUSDC_ADDR],
    }),
    publicClient.readContract({
      address: ACL_HOST_ADDR,
      abi: ACL_ABI,
      functionName: "isHandleDelegatedForUserDecryption",
      args: [delegator.address, delegate.address, CUSDC_ADDR, balHandle],
    }),
  ]);
  console.log(`  [ACL after grant] expirationDate=${expAfterDelegate}, isHandleDelegated=${handleDelegatedAfterGrant}`);

  const revokeTx = await delegatorWc.writeContract({
    address: ACL_HOST_ADDR,
    abi: ACL_ABI,
    functionName: "revokeDelegationForUserDecryption",
    args: [delegate.address, CUSDC_ADDR],
    gasPrice: gasPrice0,
  });
  const revokeRcpt = await waitTx(revokeTx, `revokeDelegationForUserDecryption(${delegate.address}, cUSDCMock)`);

  const [expAfterRevoke, handleDelegatedAfterRevoke] = await Promise.all([
    publicClient.readContract({
      address: ACL_HOST_ADDR,
      abi: ACL_ABI,
      functionName: "getUserDecryptionDelegationExpirationDate",
      args: [delegator.address, delegate.address, CUSDC_ADDR],
    }),
    publicClient.readContract({
      address: ACL_HOST_ADDR,
      abi: ACL_ABI,
      functionName: "isHandleDelegatedForUserDecryption",
      args: [delegator.address, delegate.address, CUSDC_ADDR, balHandle],
    }),
  ]);
  console.log(`  [ACL after revoke] expirationDate=${expAfterRevoke}, isHandleDelegated=${handleDelegatedAfterRevoke}`);

  // === Scenario F: 18-Order Multi-Tick Multi-Chunk Stress Test ===
  console.log("\n=== Scenario F: Pre-Encrypting 18 Multi-Tick Orders (3 buyers x 3, 3 sellers x 3) ===");
  const planF: PlannedOrder[] = [
    // 9 buys across L19 ($609), L18 ($606), L17 ($603): L19=75, L18=90 (cum 165), L17=120 (cum 285)
    { wallet: wallets.buyers[0], side: "buy", lots: 30, limitLevel: 19 },
    { wallet: wallets.buyers[0], side: "buy", lots: 25, limitLevel: 18 },
    { wallet: wallets.buyers[0], side: "buy", lots: 35, limitLevel: 17 },
    { wallet: wallets.buyers[1], side: "buy", lots: 25, limitLevel: 19 },
    { wallet: wallets.buyers[1], side: "buy", lots: 30, limitLevel: 18 },
    { wallet: wallets.buyers[1], side: "buy", lots: 40, limitLevel: 17 },
    { wallet: wallets.buyers[2], side: "buy", lots: 20, limitLevel: 19 },
    { wallet: wallets.buyers[2], side: "buy", lots: 35, limitLevel: 18 },
    { wallet: wallets.buyers[2], side: "buy", lots: 45, limitLevel: 17 },
    // 9 sells across L15 ($597), L16 ($600), L17 ($603): L15=75, L16=70 (cum 145), L17=75 (cum 220)
    { wallet: wallets.sellers[0], side: "sell", lots: 25, limitLevel: 15 },
    { wallet: wallets.sellers[0], side: "sell", lots: 25, limitLevel: 16 },
    { wallet: wallets.sellers[0], side: "sell", lots: 20, limitLevel: 17 },
    { wallet: wallets.sellers[1], side: "sell", lots: 30, limitLevel: 15 },
    { wallet: wallets.sellers[1], side: "sell", lots: 20, limitLevel: 16 },
    { wallet: wallets.sellers[1], side: "sell", lots: 25, limitLevel: 17 },
    { wallet: wallets.sellers[2], side: "sell", lots: 20, limitLevel: 15 },
    { wallet: wallets.sellers[2], side: "sell", lots: 25, limitLevel: 16 },
    { wallet: wallets.sellers[2], side: "sell", lots: 30, limitLevel: 17 },
  ];

  const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient: delegatorWc,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  const encryptedOrders: EncryptedOrder[] = [];
  try {
    for (const o of planF) {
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
      console.log(`  [enc ${encryptedOrders.length + 1}/18] ${o.wallet.label} ${o.side.toUpperCase()} ${o.lots}@L${o.limitLevel} (${encryptMs}ms)`);
      encryptedOrders.push({
        ...o,
        encryptedQuantity: enc.encryptedValues[0] as Hex,
        encryptedLimit: enc.encryptedValues[1] as Hex,
        inputProof: enc.inputProof as Hex,
        encryptMs,
      });
    }
  } finally {
    sdk.dispose();
  }

  // Open a clean fresh 60s batch using demo-buyer-1 (permissionless roll(), avoids Oracle keeper nonce collision!)
  let cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
  let info = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
  let blk = await publicClient.getBlock();
  let rollTx: Hex | null = null;
  const countsNow = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [cur] });

  if (blk.timestamp <= info[1] && (countsNow[0] > 0 || countsNow[1] > 0 || info[1] - blk.timestamp < 35n)) {
    const waitSec = Number(info[1] - blk.timestamp) + 3;
    console.log(`  [Batch #${cur}] waiting ${waitSec}s for window expiry before permissionless roll()...`);
    await sleep(waitSec * 1000);
    blk = await publicClient.getBlock();
  }

  const gasPrice = await getGasPrice();
  if (blk.timestamp > info[1]) {
    const h = await delegatorWc.writeContract({
      address: MARKET_ADDR,
      abi: MARKET_ABI,
      functionName: "roll",
      gasPrice,
    });
    await waitTx(h, "permissionless roll() by demo-buyer-1");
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
  const startBlock = await publicClient.getBlockNumber();
  console.log(`\n=== Submitting 18 Orders into Batch #${cur} (closeAt=${closeAt}, center=$${ladderPrices[16]}, startBlock=${startBlock}) ===`);

  // Group by wallet address: 6 wallets run in parallel, 3 orders per wallet run sequentially with explicit nonce
  const byWallet = new Map<string, EncryptedOrder[]>();
  for (const o of encryptedOrders) {
    const key = o.wallet.address.toLowerCase();
    const list = byWallet.get(key) ?? [];
    list.push(o);
    byWallet.set(key, list);
  }

  const submittedNested = await Promise.all(
    [...byWallet.values()].map(async (walletOrders) => {
      const w = walletOrders[0].wallet;
      const wc = makeWalletClient(w.privateKey);
      let nonce = await publicClient.getTransactionCount({ address: w.address, blockTag: "pending" });
      const results = [];
      for (const o of walletOrders) {
        const fn = o.side === "buy" ? "submitBuy" : "submitSell";
        const hash = await wc.writeContract({
          address: MARKET_ADDR,
          abi: MARKET_ABI,
          functionName: fn,
          args: [ladderId, cur, o.encryptedQuantity, o.encryptedLimit, o.inputProof],
          value: ORDER_FEE_WEI,
          gas: o.side === "buy" ? 8_500_000n : 6_800_000n,
          gasPrice,
          nonce,
        });
        nonce += 1;
        const [rcpt, txObj] = await Promise.all([
          waitTx(hash, `${w.label} ${fn}(${o.lots}@L${o.limitLevel})`),
          publicClient.getTransaction({ hash }),
        ]);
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
            // ignore non-Submitted logs
          }
        }
        results.push({
          label: w.label,
          owner: w.address,
          side: o.side,
          lots: o.lots,
          limitLevel: o.limitLevel,
          limitPrice: ladderPrices[o.limitLevel],
          orderId,
          txHash: hash,
          blockNumber: Number(rcpt.blockNumber),
          gasUsed: rcpt.gasUsed.toString(),
          calldataBytes: (txObj.input.length - 2) / 2,
          encryptMs: o.encryptMs,
        });
      }
      return results;
    }),
  );

  const submitted = submittedNested.flat().sort((a, b) => a.orderId - b.orderId);
  const orderIds = submitted.map((s) => s.orderId);
  const batchCounts = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [cur] });
  console.log(`\n=== All ${submitted.length} Orders Landed in Batch #${cur} (on-chain counts: ${batchCounts[0]} bids / ${batchCounts[1]} asks) ===`);

  // Wait for 24/7 autonomous Oracle keeper to clearStep (6x), settle via Relayer v2 KMS, and multi-chunk claim all 18 orders
  console.log("Waiting for 24/7 Oracle Keeper to autonomously execute 6 clearStep + KMS settle + multi-chunk claims...");
  const deadlineMs = Date.now() + 300_000;
  let finalState = 1;
  while (Date.now() < deadlineMs) {
    const inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
    finalState = Number(inf[0]);
    const claimedFlags = await Promise.all(
      orderIds.map(async (id) => {
        const r = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "receipt", args: [BigInt(id)] });
        return r.claimed;
      }),
    );
    const claimedCount = claimedFlags.filter(Boolean).length;
    console.log(`  [monitor] Batch #${cur}: state=${finalState} phase=${inf[4]} cursor=${inf[5]} claimed=${claimedCount}/${orderIds.length}`);
    if (finalState === 5 && claimedCount === orderIds.length) {
      break;
    }
    if (finalState === 4) {
      throw new Error(`Batch #${cur} unexpectedly transitioned to REFUNDING!`);
    }
    await sleep(6_000);
  }

  if (finalState !== 5) {
    throw new Error(`Timed out waiting for Batch #${cur} to settle (state=${finalState}).`);
  }

  const endBlock = await publicClient.getBlockNumber();
  const [finalResult, finalHandles] = await Promise.all([
    publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "result", args: [cur] }),
    publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "handles", args: [cur] }),
  ]);

  // Scan Advanced & Claimed logs to recover exact clearStep, settle, and multi-chunk claim txs
  const advLogs = await publicClient.getLogs({
    address: MARKET_ADDR,
    event: parseAbi(["event Advanced(uint64 indexed batch, uint8 state, uint8 phase, uint8 cursor)"])[0],
    args: { batch: cur },
    fromBlock: startBlock,
    toBlock: endBlock,
  });

  const orderIdSet = new Set(orderIds);
  const claimedLogs = await publicClient.getLogs({
    address: MARKET_ADDR,
    event: parseAbi(["event Claimed(uint256 indexed id, bool refundOnly)"])[0],
    fromBlock: startBlock,
    toBlock: endBlock,
  });

  const clearSteps: Array<{ txHash: Hex; blockNumber: number; state: number; phase: number; cursor: number; gasUsed: string }> = [];
  let settleTxHash: Hex | null = null;
  let settleBlockNumber: number | null = null;
  let settleGasUsed: string | null = null;
  for (const log of advLogs) {
    const state = Number((log.args as { state?: number }).state ?? 0);
    const phase = Number((log.args as { phase?: number }).phase ?? 0);
    const cursor = Number((log.args as { cursor?: number }).cursor ?? 0);
    const rcpt = await publicClient.getTransactionReceipt({ hash: log.transactionHash });
    if (state === 5) {
      settleTxHash = log.transactionHash;
      settleBlockNumber = Number(log.blockNumber);
      settleGasUsed = rcpt.gasUsed.toString();
    } else {
      clearSteps.push({
        txHash: log.transactionHash,
        blockNumber: Number(log.blockNumber),
        state,
        phase,
        cursor,
        gasUsed: rcpt.gasUsed.toString(),
      });
    }
  }

  // Group Claimed events by transactionHash to see exact HCU-safe multi-chunk batching!
  const claimsByTx = new Map<Hex, { txHash: Hex; blockNumber: number; orderIds: number[]; gasUsed?: string }>();
  for (const log of claimedLogs) {
    const oid = Number((log.args as { id?: bigint }).id ?? -1n);
    if (!orderIdSet.has(oid)) continue;
    const txHash = log.transactionHash;
    const entry = claimsByTx.get(txHash) ?? {
      txHash,
      blockNumber: Number(log.blockNumber),
      orderIds: [],
    };
    entry.orderIds.push(oid);
    claimsByTx.set(txHash, entry);
  }
  for (const entry of claimsByTx.values()) {
    entry.orderIds.sort((a, b) => a - b);
    const rcpt = await publicClient.getTransactionReceipt({ hash: entry.txHash });
    entry.gasUsed = rcpt.gasUsed.toString();
  }
  const claimChunks = [...claimsByTx.values()].sort((a, b) => a.blockNumber - b.blockNumber);

  console.log(`\n=== Batch #${cur} SETTLED & ALL ${orderIds.length} ORDERS CLAIMED IN ${claimChunks.length} CHUNKS ===`);
  console.log(`  Result: ok=${finalResult.ok}, k*=${finalResult.k} ($${ladderPrices[Number(finalResult.k)]}), T=${finalResult.volume}, buyersRationed=${finalResult.buyersRationed}, A_p=${finalResult.priority}, A_lvl=${finalResult.level}`);
  console.log(`  Settle tx: ${settleTxHash} (gas=${settleGasUsed ?? "?"})`);
  for (const ch of claimChunks) {
    console.log(`  Claim chunk (${ch.orderIds.length} orders [${ch.orderIds.join(",")}]): ${ch.txHash} (gas=${ch.gasUsed})`);
  }

  // Final post-run balances
  const finalBalances: Record<string, string> = {};
  for (const w of allSix) {
    finalBalances[w.label] = formatEther(await publicClient.getBalance({ address: w.address }));
  }

  const proofOut = {
    generatedAt: new Date().toISOString(),
    chainId: 97,
    marketAddress: MARKET_ADDR,
    cwBnbAddress: CWBNB_ADDR,
    cUsdcAddress: CUSDC_ADDR,
    aclHostAddress: ACL_HOST_ADDR,
    wrapperRegistryAddress: REGISTRY_ADDR,
    wrapperRegistryStatus: {
      cUSDCMock: cUsdcRegistered,
      cWBNB: cWbnbRegistered,
    },
    scenarioF_stress18: {
      id: "F",
      name: "18-Order Multi-Tick Multi-Chunk Scalability Stress Test (O(1) 6-Step Clearing)",
      batchId: Number(cur),
      ladderId,
      closeAt: Number(closeAt),
      clearingPrice: ladderPrices[Number(finalResult.k)],
      finalState,
      rollTx,
      orderCount: submitted.length,
      bidCount: Number(batchCounts[0]),
      askCount: Number(batchCounts[1]),
      orderSourceLabel: "18 orders across 6 explicitly disclosed demo wallets (3 buyers x 3 ticks, 3 sellers x 3 ticks)",
      orders: submitted,
      result: {
        ok: finalResult.ok,
        k: Number(finalResult.k),
        volume: Number(finalResult.volume),
        buyersRationed: finalResult.buyersRationed,
        priority: Number(finalResult.priority),
        level: Number(finalResult.level),
      },
      handles: [...finalHandles],
      clearSteps,
      settleTx: settleTxHash,
      settleBlockNumber,
      settleGasUsed,
      claimChunks,
    },
    scenarioG_revocableAcl: {
      name: "Revocable Time-Bounded IACL Delegation Lifecycle (BNB_ACL_HOST)",
      aclContract: ACL_HOST_ADDR,
      tokenContract: CUSDC_ADDR,
      delegator: delegator.address,
      delegate: delegate.address,
      balanceHandleChecked: balHandle,
      requestedExpirationDate: Number(expirationDate),
      delegateTx,
      delegateBlockNumber: Number(delegateRcpt.blockNumber),
      delegateGasUsed: delegateRcpt.gasUsed.toString(),
      expirationAfterDelegate: Number(expAfterDelegate),
      isHandleDelegatedAfterGrant: handleDelegatedAfterGrant,
      revokeTx,
      revokeBlockNumber: Number(revokeRcpt.blockNumber),
      revokeGasUsed: revokeRcpt.gasUsed.toString(),
      expirationAfterRevoke: Number(expAfterRevoke),
      isHandleDelegatedAfterRevoke: handleDelegatedAfterRevoke,
    },
    postRunWalletTbnb: finalBalances,
  };

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(proofOut, null, 2));
  console.log(`\n=== WRITTEN V3 LIVE PROOFS -> ${outputFile} ===`);
  process.exit(0);
}

main().catch((err) => {
  console.error("V3 LIVE STRESS RUN FAILED:", err);
  process.exit(1);
});
