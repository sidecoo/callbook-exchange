/**
 * Reproducible live Chain 97 Scenario E verification script:
 *   1. Creates a fresh test wallet outside the 6 disclosed demo-MM wallets.
 *   2. Mints/wraps 5 cUSDCMock and sets TwoSidedMarket as ERC-7984 operator.
 *   3. Submits ONE single encrypted BUY order (50 lots @ L19 = $609).
 *   4. Waits for the separate event-triggered demo MM (scripts/demo-mm/counterparty-bot.ts)
 *      to backfill counterparties inside the 60s window and for the Relayer v2 keeper
 *      to settle + claim the batch.
 *   5. Runs live EIP-712 userDecrypt from the test wallet to verify fill & price improvement.
 *
 * Usage (with callbook-keeper and callbook-demo-mm already running):
 *   FUNDER_KEY_FILE=/path/to/funded.key node scripts/live-batches/run-external-mm-test.ts
 */

import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";

const RPC_URL = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const USDCMOCK = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" as Address;
const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const ORDER_FEE_WEI = 100_000_000_000_000n;
const MIN_GAS_PRICE = 100_000_000n;

const MARKET_ABI = parseAbi([
  "function current() view returns (uint64)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function prices(uint64 id) view returns (uint64[])",
  "function result(uint64 id) view returns (bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level)",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function roll() external returns (uint64)",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) external payable returns (uint256)",
  "event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)",
]);

const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
]);

const ERC7984_ABI = parseAbi([
  "function wrap(address to, uint256 amount) external",
  "function setOperator(address operator, uint48 until) external",
]);

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL, { timeout: 15_000, retryCount: 2 }),
});

function normPk(raw: string): Hex {
  const s = raw.trim();
  return (s.startsWith("0x") ? s : `0x${s}`) as Hex;
}

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function main() {
  const funderKeyFile = process.env.FUNDER_KEY_FILE;
  if (!funderKeyFile || !fs.existsSync(funderKeyFile)) {
    throw new Error("Set FUNDER_KEY_FILE to a funded Chain 97 private key file (needs ~0.002 tBNB).");
  }
  const funderAcct = privateKeyToAccount(normPk(fs.readFileSync(funderKeyFile, "utf8")));
  const wcFunder = createWalletClient({ account: funderAcct, chain: bscTestnet, transport: http(RPC_URL) });

  const extPk = generatePrivateKey();
  const extAcct = privateKeyToAccount(extPk);
  console.log("[scenario-e] fresh test wallet outside 6 demo-MM wallets:", extAcct.address);

  const fundTx = await wcFunder.sendTransaction({
    to: extAcct.address,
    value: parseEther("0.0018"),
    gasPrice: await getGasPrice(),
  });
  await publicClient.waitForTransactionReceipt({ hash: fundTx });

  const wcExt = createWalletClient({ account: extAcct, chain: bscTestnet, transport: http(RPC_URL) });
  const gp = await getGasPrice();
  for (const call of [
    () => wcExt.writeContract({ address: USDCMOCK, abi: ERC20_ABI, functionName: "mint", args: [extAcct.address, 5_000_000n], gasPrice: gp }),
    () => wcExt.writeContract({ address: USDCMOCK, abi: ERC20_ABI, functionName: "approve", args: [CUSDC, 5_000_000n], gasPrice: gp }),
    () => wcExt.writeContract({ address: CUSDC, abi: ERC7984_ABI, functionName: "wrap", args: [extAcct.address, 5_000_000n], gas: 3_000_000n, gasPrice: gp }),
    () => wcExt.writeContract({ address: CUSDC, abi: ERC7984_ABI, functionName: "setOperator", args: [MARKET, Math.floor(Date.now() / 1000) + 86400], gasPrice: gp }),
  ]) {
    const h = await call();
    await publicClient.waitForTransactionReceipt({ hash: h });
  }

  let curBatch = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "current" });
  let [curInfo, blk] = await Promise.all([
    publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "info", args: [curBatch] }),
    publicClient.getBlock(),
  ]);
  if (curInfo[0] !== 1 || curInfo[1] <= blk.timestamp + 25n) {
    const rHash = await wcFunder.writeContract({ address: MARKET, abi: MARKET_ABI, functionName: "roll", gasPrice: await getGasPrice() });
    await publicClient.waitForTransactionReceipt({ hash: rHash });
    curBatch = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "current" });
    curInfo = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "info", args: [curBatch] });
  }
  const ladderPrices = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "prices", args: [curBatch] });

  const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient: wcExt,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  const tEnc = Date.now();
  const enc = await sdk.encrypt(
    {
      values: [
        { type: "euint64", value: 50n },
        { type: "euint8", value: 19n },
      ],
      contractAddress: MARKET,
      userAddress: extAcct.address,
    },
    { timeout: 120_000 },
  );
  const encryptMs = Date.now() - tEnc;

  curBatch = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "current" });
  curInfo = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "info", args: [curBatch] });

  const submitHash = await wcExt.writeContract({
    address: MARKET,
    abi: MARKET_ABI,
    functionName: "submitBuy",
    args: [curInfo[3], curBatch + 2n, enc.encryptedValues[0] as Hex, enc.encryptedValues[1] as Hex, enc.inputProof as Hex],
    value: ORDER_FEE_WEI,
    gas: 8_500_000n,
    gasPrice: await getGasPrice(),
  });
  const rcpt = await publicClient.waitForTransactionReceipt({ hash: submitHash });
  let orderId = 0n;
  let batchId = curBatch;
  for (const log of rcpt.logs) {
    try {
      const parsed = decodeEventLog({ abi: MARKET_ABI, data: log.data, topics: log.topics });
      if (parsed.eventName === "Submitted") {
        orderId = parsed.args.id;
        batchId = parsed.args.batch;
      }
    } catch {
      // ignore unrelated logs
    }
  }
  console.log(`[scenario-e] submitted order #${orderId} in batch #${batchId}: ${submitHash}`);

  const deadline = Date.now() + 260_000;
  while (Date.now() < deadline) {
    const [bInfo, oRcpt] = await Promise.all([
      publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "info", args: [batchId] }),
      publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "receipt", args: [orderId] }),
    ]);
    if (bInfo[0] === 5 && oRcpt.claimed) {
      const bRes = await publicClient.readContract({ address: MARKET, abi: MARKET_ABI, functionName: "result", args: [batchId] });
      const clearingPrice = Number(ladderPrices[Number(bRes[1])]);
      const tDec = Date.now();
      const dec = await sdk.decryption.decryptValues(
        [
          { encryptedValue: oRcpt.limit, contractAddress: MARKET },
          { encryptedValue: oRcpt.fill, contractAddress: MARKET },
          { encryptedValue: oRcpt.payment, contractAddress: MARKET },
          { encryptedValue: oRcpt.refund, contractAddress: MARKET },
        ],
        { timeout: 60_000 },
      );
      sdk.dispose();
      const unwrap = (v: unknown) => (typeof v === "object" && v !== null && "value" in v ? Number((v as { value: unknown }).value) : Number(v));
      const out = {
        batchId: Number(batchId),
        orderId: Number(orderId),
        txHash: submitHash,
        encryptMs,
        decryptMs: Date.now() - tDec,
        clearingPriceUsd: clearingPrice,
        decrypted: {
          limit: unwrap(dec[oRcpt.limit]),
          fill: unwrap(dec[oRcpt.fill]),
          payment: unwrap(dec[oRcpt.payment]),
          refund: unwrap(dec[oRcpt.refund]),
        },
      };
      const outFile = process.env.OUTPUT_FILE;
      if (outFile) {
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
      }
      console.log("[scenario-e] SETTLED & DECRYPTED:", JSON.stringify(out, null, 2));
      process.exit(0);
    }
    if (bInfo[0] === 4) {
      throw new Error(`Batch #${batchId} ended REFUNDING instead of SETTLED`);
    }
    await new Promise((r) => setTimeout(r, 6000));
  }
  sdk.dispose();
  throw new Error(`Timed out waiting for batch #${batchId}`);
}

main().catch((err) => {
  console.error("[scenario-e] failed:", err);
  process.exit(1);
});
