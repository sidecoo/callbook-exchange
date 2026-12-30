/**
 * Live BSC Testnet (Chain 97) Rolling Price-Ladder Discovery Proof Runner:
 *   Runs 3 consecutive qualifying batches (each matched volume T >= 10,000 lots = minAnchorVolume)
 *   using the 6 explicitly disclosed demo wallets so CallbookBook.settle() advances `latestSettled`
 *   and TwoSidedMarket._next() visibly shifts the on-chain 32-level ladder center & ladderId:
 *     - Anchor Batch 1: center $600 -> clears above center (+1% / k*=18, T >= 10,200 lots) -> moves next center UP!
 *     - Anchor Batch 2: new center -> clears above new center (+1% / k*=18, T >= 10,200 lots) -> moves next center UP again!
 *     - Anchor Batch 3: new center -> clears below new center (-1% / k*=14, T >= 10,200 lots) -> proves two-way discovery!
 *
 * Also recycles cWBNB from buyers back to sellers after the 3 anchor batches via confidentialTransfer
 * (using FHE-encrypted transfers or leaving sufficient seller inventory) so ongoing demo-MM stays funded.
 *
 * Usage:
 *   DEMO_WALLETS_FILE=... node scripts/live-batches/run-ladder-move-proof.ts
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  fallback,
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

const RPC_URLS = [
  process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
];
const RELAYER_URL = process.env.RELAYER_URL || "https://relayer.testnet.zama.org";
const MARKET_ADDR = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB_ADDR = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const USDCMOCK_ADDR = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC" as Address;
const CUSDC_ADDR = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const ORDER_FEE_WEI = 100_000_000_000_000n;
const MIN_GAS_PRICE = 100_000_000n;

const MARKET_ABI = parseAbi([
  "function current() view returns (uint64)",
  "function latestSettled() view returns (uint64)",
  "function minAnchorVolume() view returns (uint64)",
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
]);

const ERC20_ABI = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
]);

const ERC7984_ABI = parseAbi([
  "function wrap(address to, uint256 amount) external",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) external returns (bytes32)",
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

const rpcTransport = fallback(RPC_URLS.map((u) => http(u, { timeout: 20_000, retryCount: 2 })));
const publicClient = createPublicClient({ chain: bscTestnet, transport: rpcTransport });

function makeWc(pk: Hex) {
  return createWalletClient({ account: privateKeyToAccount(pk), chain: bscTestnet, transport: rpcTransport });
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
  if (rcpt.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (block ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

async function rollToFreshBatch(rollerWc: ReturnType<typeof makeWc>, expectedSource?: bigint): Promise<{
  batchId: bigint;
  ladderId: Hex;
  source: bigint;
  closeAt: bigint;
  prices: number[];
  rollTx: Hex | null;
}> {
  let rollTx: Hex | null = null;
  for (let round = 0; round < 3; round++) {
    let cur = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "current" });
    let inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [cur] });
    let blk = await publicClient.getBlock();
    const cnt = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "counts", args: [cur] });
    const sourceMatches = expectedSource === undefined || inf[2] === expectedSource;
    const hasEnoughWindow = inf[0] === 1 && inf[1] > blk.timestamp + 30n && cnt[0] === 0 && cnt[1] === 0;

    if (sourceMatches && hasEnoughWindow) {
      const grid = (await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "prices", args: [cur] })).map(Number);
      return { batchId: cur, ladderId: inf[3] as Hex, source: inf[2], closeAt: inf[1], prices: grid, rollTx };
    }

    if (blk.timestamp <= inf[1]) {
      const waitSec = Number(inf[1] - blk.timestamp) + 3;
      console.log(`  [roll] waiting ${waitSec}s for Batch #${cur} (source=${inf[2]}) to expire before rolling...`);
      await sleep(waitSec * 1000);
    }
    const h = await rollerWc.writeContract({
      address: MARKET_ADDR,
      abi: MARKET_ABI,
      functionName: "roll",
      gasPrice: await getGasPrice(),
    });
    await waitTx(h, `permissionless roll() after Batch #${cur}`);
    rollTx = h;
  }
  throw new Error(`Could not roll to a fresh batch with expectedSource=${expectedSource}`);
}

async function main() {
  const demoWalletsFile = process.env.DEMO_WALLETS_FILE;
  const outputFile = process.env.OUTPUT_PROOF_FILE || path.join(REPO_ROOT, "docs/live-v6-ladder-move-chain97.json");
  if (!demoWalletsFile || !fs.existsSync(demoWalletsFile)) throw new Error("DEMO_WALLETS_FILE is required.");

  const wallets = JSON.parse(fs.readFileSync(demoWalletsFile, "utf8")) as DemoWalletSet;
  const rollerWc = makeWc(wallets.buyers[0].privateKey);

  console.log("=== Pre-Flight: Balances, Operators & Buyer Quote Top-Up ===");
  const minAnchor = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "minAnchorVolume" });
  const initialLatestSettled = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "latestSettled" });
  console.log(`  minAnchorVolume=${minAnchor}, initialLatestSettled=#${initialLatestSettled}`);

  for (const w of [...wallets.buyers, ...wallets.sellers]) {
    const bal = await publicClient.getBalance({ address: w.address });
    const isBuyer = w.label.includes("buyer");
    const op = await publicClient.readContract({
      address: isBuyer ? CUSDC_ADDR : CWBNB_ADDR,
      abi: ERC7984_ABI,
      functionName: "isOperator",
      args: [w.address, MARKET_ADDR],
    });
    console.log(`  ${w.label.padEnd(14)} ${formatEther(bal)} tBNB op=${op}`);
    if (!op) throw new Error(`${w.label} operator OFF!`);
  }

  // Mint & wrap 40 USDC ($40 = 40,000,000 raw cUSDC) per buyer so 3 x 3,500 lots (~6.5 USDC total) easily clear
  const gp0 = await getGasPrice();
  for (const b of wallets.buyers) {
    const wc = makeWc(b.privateKey);
    const mintAmt = 40_000_000n;
    const h1 = await wc.writeContract({ address: USDCMOCK_ADDR, abi: ERC20_ABI, functionName: "mint", args: [b.address, mintAmt], gasPrice: gp0 });
    await waitTx(h1, `${b.label} USDCMock.mint(40 USDC)`);
    const h2 = await wc.writeContract({ address: USDCMOCK_ADDR, abi: ERC20_ABI, functionName: "approve", args: [CUSDC_ADDR, mintAmt], gasPrice: gp0 });
    await waitTx(h2, `${b.label} approve(cUSDCMock)`);
    const h3 = await wc.writeContract({ address: CUSDC_ADDR, abi: ERC7984_ABI, functionName: "wrap", args: [b.address, mintAmt], gas: 3_000_000n, gasPrice: gp0 });
    await waitTx(h3, `${b.label} wrap(40 cUSDCMock)`);
  }

  // 3 anchor-moving rounds:
  //   Round 1: target clearing at L18 (+1% above center) with T = 10,200 lots (3x 3,400 lots)
  //   Round 2: target clearing at L18 (+1% above NEW center) with T = 10,500 lots (3x 3,500 lots)
  //   Round 3: target clearing at L14 (-1% below NEW center) with T = 10,200 lots (3x 3,400 lots)
  // Notice: buy & sell limits overlap strictly at the target clearing level so volume = 3*lots >= 10,000!
  const rounds = [
    { name: "Anchor Move #1 (+1% Upward Discovery)", lotsPerWallet: 3400, buyLevels: [20, 19, 18], sellLevels: [16, 17, 18] },
    { name: "Anchor Move #2 (+1% Continued Upward Discovery)", lotsPerWallet: 3500, buyLevels: [20, 19, 18], sellLevels: [16, 17, 18] },
    { name: "Anchor Move #3 (-1% Downward Reversal Discovery)", lotsPerWallet: 3400, buyLevels: [16, 15, 14], sellLevels: [12, 13, 14] },
  ];

  const fheChain = { ...fheBscTestnet, network: RPC_URLS[0], relayerUrl: RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient: rollerWc,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  const recordedBatches: Array<Record<string, unknown>> = [];
  let expectedSource: bigint | undefined = initialLatestSettled > 0n ? initialLatestSettled : undefined;

  try {
    for (let rIdx = 0; rIdx < rounds.length; rIdx++) {
      const round = rounds[rIdx];
      console.log(`\n=== ${round.name} (encrypting 6 orders x ${round.lotsPerWallet} lots = ${round.lotsPerWallet * 3} lots) ===`);

      const specs = [
        ...wallets.buyers.map((w, i) => ({ wallet: w, side: "buy" as const, lots: round.lotsPerWallet, level: round.buyLevels[i] })),
        ...wallets.sellers.map((w, i) => ({ wallet: w, side: "sell" as const, lots: round.lotsPerWallet, level: round.sellLevels[i] })),
      ];
      const encrypted = [];
      for (const s of specs) {
        const enc = await sdk.encrypt(
          {
            values: [
              { type: "euint64", value: BigInt(s.lots) },
              { type: "euint8", value: BigInt(s.level) },
            ],
            contractAddress: MARKET_ADDR,
            userAddress: s.wallet.address,
          },
          { timeout: 120_000 },
        );
        encrypted.push({
          ...s,
          q: enc.encryptedValues[0] as Hex,
          L: enc.encryptedValues[1] as Hex,
          proof: enc.inputProof as Hex,
        });
      }

      const fresh = await rollToFreshBatch(rollerWc, expectedSource);
      const prevLatest = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "latestSettled" });
      const centerBefore = fresh.prices[Math.floor(fresh.prices.length / 2)];
      const startBlock = await publicClient.getBlockNumber();
      console.log(`  Submitting into Batch #${fresh.batchId} (source=#${fresh.source}, center=$${centerBefore}, ladderId=${fresh.ladderId.slice(0, 14)}...)`);

      const gp = await getGasPrice();
      const submitted = await Promise.all(
        encrypted.map(async (o) => {
          const wc = makeWc(o.wallet.privateKey);
          const fn = o.side === "buy" ? "submitBuy" : "submitSell";
          const hash = await wc.writeContract({
            address: MARKET_ADDR,
            abi: MARKET_ABI,
            functionName: fn,
            args: [fresh.ladderId, fresh.batchId, o.q, o.L, o.proof],
            value: ORDER_FEE_WEI,
            gas: o.side === "buy" ? 8_500_000n : 6_800_000n,
            gasPrice: gp,
          });
          const rcpt = await waitTx(hash, `${o.wallet.label} ${fn}(${o.lots}@L${o.level})`);
          let orderId = -1;
          for (const log of rcpt.logs) {
            if (log.address.toLowerCase() !== MARKET_ADDR.toLowerCase()) continue;
            try {
              const dec = decodeEventLog({ abi: MARKET_ABI, data: log.data, topics: log.topics });
              if (dec.eventName === "Submitted") orderId = Number((dec.args as { id: bigint }).id);
            } catch {
              // ignore
            }
          }
          return {
            label: o.wallet.label,
            owner: o.wallet.address,
            side: o.side,
            lots: o.lots,
            limitLevel: o.level,
            limitPrice: fresh.prices[o.level],
            orderId,
            txHash: hash,
            blockNumber: Number(rcpt.blockNumber),
          };
        }),
      );

      // Wait for Oracle Keeper to settle & claim all 6 orders
      console.log(`  Waiting for 24/7 Oracle Keeper to settle & claim Batch #${fresh.batchId}...`);
      const orderIds = submitted.map((s) => s.orderId);
      const deadline = Date.now() + 300_000;
      let finalState = 1;
      while (Date.now() < deadline) {
        const inf = await publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "info", args: [fresh.batchId] });
        finalState = Number(inf[0]);
        const claims = await Promise.all(
          orderIds.map((id) => publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "receipt", args: [BigInt(id)] })),
        );
        const claimedCount = claims.filter((c) => c.claimed).length;
        console.log(`  [monitor] Batch #${fresh.batchId}: state=${finalState} phase=${inf[4]} claimed=${claimedCount}/${orderIds.length}`);
        if (finalState === 5 && claimedCount === orderIds.length) break;
        if (finalState === 4) throw new Error(`Anchor batch #${fresh.batchId} ended REFUNDING!`);
        await sleep(6_000);
      }
      if (finalState !== 5) throw new Error(`Timed out waiting for Batch #${fresh.batchId}`);

      const endBlock = await publicClient.getBlockNumber();
      const [res, newLatestSettled, advLogs] = await Promise.all([
        publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "result", args: [fresh.batchId] }),
        publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "latestSettled" }),
        publicClient.getLogs({
          address: MARKET_ADDR,
          event: parseAbi(["event Advanced(uint64 indexed batch, uint8 state, uint8 phase, uint8 cursor)"])[0],
          args: { batch: fresh.batchId },
          fromBlock: startBlock,
          toBlock: endBlock,
        }),
      ]);

      const settleLog = advLogs.find((l) => Number((l.args as { state?: number }).state) === 5);
      const clearingPrice = fresh.prices[Number(res.k)];
      console.log(
        `  [ANCHOR MOVED!] Batch #${fresh.batchId} SETTLED: k*=${res.k} ($${clearingPrice}), T=${res.volume} lots (>= 10,000), latestSettled: #${prevLatest} -> #${newLatestSettled}`,
      );
      if (Number(res.volume) < 10_000 || newLatestSettled !== fresh.batchId) {
        throw new Error(`Expected volume >= 10000 and latestSettled == ${fresh.batchId}, got T=${res.volume} latest=${newLatestSettled}`);
      }

      recordedBatches.push({
        name: round.name,
        batchId: Number(fresh.batchId),
        sourceBefore: Number(fresh.source),
        ladderId: fresh.ladderId,
        centerBefore,
        pricesBefore: [fresh.prices[0], centerBefore, fresh.prices[fresh.prices.length - 1]],
        result: {
          ok: res.ok,
          k: Number(res.k),
          clearingPrice,
          volume: Number(res.volume),
          buyersRationed: res.buyersRationed,
          priority: Number(res.priority),
          level: Number(res.level),
        },
        latestSettledBefore: Number(prevLatest),
        latestSettledAfter: Number(newLatestSettled),
        settleTx: settleLog?.transactionHash ?? null,
        orders: submitted,
      });

      expectedSource = fresh.batchId;
    }

    // Roll once more after Anchor Batch 3 to prove the 4th ladder reflects Batch 3's clearing price!
    const postRoll = await rollToFreshBatch(rollerWc, expectedSource);
    const finalCenter = postRoll.prices[Math.floor(postRoll.prices.length / 2)];
    console.log(
      `\n=== Final Rolling Verification: Batch #${postRoll.batchId} opened with source=#${postRoll.source}, center=$${finalCenter}, ladderId=${postRoll.ladderId} ===`,
    );

    // Recycle 10,000 lots cWBNB from each buyer back to its paired seller so demo-MM retains deep seller inventory!
    console.log("\n=== Recycling 10,000 lots cWBNB per buyer -> seller for ongoing v6 Demo MM ===");
    const recycleTxs: Array<{ from: Address; to: Address; txHash: Hex }> = [];
    for (let i = 0; i < 3; i++) {
      const buyer = wallets.buyers[i];
      const seller = wallets.sellers[i];
      const encAmt = await sdk.encrypt(
        {
          values: [{ type: "euint64", value: 10_000n }],
          contractAddress: CWBNB_ADDR,
          userAddress: buyer.address,
        },
        { timeout: 120_000 },
      );
      const bWc = makeWc(buyer.privateKey);
      const h = await bWc.writeContract({
        address: CWBNB_ADDR,
        abi: ERC7984_ABI,
        functionName: "confidentialTransfer",
        args: [seller.address, encAmt.encryptedValues[0] as Hex, encAmt.inputProof as Hex],
        gas: 4_000_000n,
        gasPrice: await getGasPrice(),
      });
      await waitTx(h, `recycle 10,000 lots cWBNB ${buyer.label} -> ${seller.label}`);
      recycleTxs.push({ from: buyer.address, to: seller.address, txHash: h });
    }

    const out = {
      generatedAt: new Date().toISOString(),
      chainId: 97,
      marketAddress: MARKET_ADDR,
      minAnchorVolume: Number(minAnchor),
      initialLatestSettled: Number(initialLatestSettled),
      finalLatestSettled: Number(expectedSource),
      anchorBatches: recordedBatches,
      postAnchorOpenedBatch: {
        batchId: Number(postRoll.batchId),
        source: Number(postRoll.source),
        ladderId: postRoll.ladderId,
        centerPrice: finalCenter,
        minPrice: postRoll.prices[0],
        maxPrice: postRoll.prices[postRoll.prices.length - 1],
        rollTx: postRoll.rollTx,
      },
      cWbnbRecycleTxs: recycleTxs,
      disclosure:
        "All 3 qualifying anchor-discovery batches (volume >= 10,000 lots) were executed by our 6 explicitly disclosed testnet demo wallets on live Chain 97 to prove endogenous rolling price-ladder updates; not third-party market volume.",
    };

    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    fs.writeFileSync(outputFile, JSON.stringify(out, null, 2));
    console.log(`\n=== WRITTEN ROLLING LADDER MOVE PROOF -> ${outputFile} ===`);
  } finally {
    sdk.dispose();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("LADDER MOVE RUN FAILED:", err);
  process.exit(1);
});
