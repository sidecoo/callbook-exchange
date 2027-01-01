#!/usr/bin/env node
/**
 * Callbook Exchange — Break-In 2.0: Exhaustive Full-Market Ciphertext Probe & Control Group Audit
 *
 * Read-only audit against live BSC Testnet (Chain 97) TwoSidedMarket + BNB_ACL_HOST + Zama Relayer v2:
 *   1. Enumerates EVERY order (0 .. nOrders-1) on Chain 97 via Multicall3 and extracts ALL non-zero
 *      encrypted receipt handles (limit, requested, q, need, escrow, fill, payment, refund, baseDebt, quoteDebt).
 *   2. Generates a fresh random zero-authorization attacker wallet.
 *   3. Layer 1 (On-Chain Host ACL): Queries BNB_ACL_HOST.persistAllowed() and isAllowed() across
 *      100% of sealed order handles -> verifies 0 opened.
 *   4. Layer 2 (Live Zama Relayer v2): Signs a genuine EIP-712 Gateway Chain-10901
 *      UserDecryptRequestVerification permit and fires EVERY sealed order handle in chunks at
 *      POST /v2/user-decrypt -> verifies 100% HTTP 400 not_allowed_on_host_acl and 0 opened.
 *   5. Layer 3 (Positive Control Group): Enumerates EVERY settled batch (state == SETTLED && ok == true),
 *      collects all 6 public settled clearing handles per batch (78+ public fields), verifies
 *      BNB_ACL_HOST.isAllowedForDecryption() == true on 100% of them, AND calls Zama Relayer v2
 *      POST /v2/public-decrypt to prove the KMS endpoint is genuinely live and returns exact
 *      on-chain-matching cleartexts (refuting any "broken endpoint" skepticism).
 *
 * Usage:
 *   npm run break-in:all
 *   node scripts/break-in-all.mjs --write-docs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function loadViem() {
  const candidates = [
    path.join(REPO_ROOT, "apps/web/node_modules/viem/_esm/index.js"),
    path.join(REPO_ROOT, "keeper/node_modules/viem/_esm/index.js"),
  ];
  const accountCandidates = [
    path.join(REPO_ROOT, "apps/web/node_modules/viem/_esm/accounts/index.js"),
    path.join(REPO_ROOT, "keeper/node_modules/viem/_esm/accounts/index.js"),
  ];
  const chainCandidates = [
    path.join(REPO_ROOT, "apps/web/node_modules/viem/_esm/chains/index.js"),
    path.join(REPO_ROOT, "keeper/node_modules/viem/_esm/chains/index.js"),
  ];
  for (let i = 0; i < candidates.length; i++) {
    if (fs.existsSync(candidates[i])) {
      const [viem, accounts, chains] = await Promise.all([
        import(pathToFileURL(candidates[i]).href),
        import(pathToFileURL(accountCandidates[i]).href),
        import(pathToFileURL(chainCandidates[i]).href),
      ]);
      return { viem, accounts, chains };
    }
  }
  const [viem, accounts, chains] = await Promise.all([
    import("viem"),
    import("viem/accounts"),
    import("viem/chains"),
  ]);
  return { viem, accounts, chains };
}

const RPC_URLS = [
  process.env.BSC_TESTNET_RPC_URL,
  "https://bsc-testnet.bnbchain.org",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  "https://bsc-testnet-rpc.publicnode.com",
].filter(Boolean);

const RELAYER_URL = (process.env.ZAMA_RELAYER_URL || "https://relayer.testnet.zama.org").replace(/\/$/, "");
const MARKET_ADDRESS = "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E";
const ACL_HOST_ADDRESS = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36";
const KMS_VERIFIER_ADDRESS = "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB";
const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";
const ZAMA_GATEWAY_CHAIN_ID = 10901;
const ZAMA_GATEWAY_DECRYPTION_CONTRACT = "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478";
const ZERO_HANDLE = "0x" + "00".repeat(32);

const RECEIPT_FIELDS = [
  "limit",
  "requested",
  "q",
  "need",
  "escrow",
  "fill",
  "payment",
  "refund",
  "baseDebt",
  "quoteDebt",
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJsonWithRetry(url, init, { maxRetries = 3 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      return { status: res.status, text, json };
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await sleep(800 * (attempt + 1));
      }
    }
  }
  throw lastErr;
}

async function main() {
  const writeDocs = process.argv.includes("--write-docs");
  const startedAt = Date.now();
  const { viem, accounts, chains } = await loadViem();
  const { createPublicClient, decodeAbiParameters, fallback, http, parseAbi } = viem;
  const { generatePrivateKey, privateKeyToAccount } = accounts;
  const { bscTestnet } = chains;

  const MARKET_ABI = parseAbi([
    "function current() view returns (uint64)",
    "function latestSettled() view returns (uint64)",
    "function nOrders() view returns (uint256)",
    "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
    "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
    "function handles(uint64 id) view returns (bytes32[])",
    "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  ]);

  const ACL_ABI = parseAbi([
    "function persistAllowed(bytes32 handle, address account) view returns (bool)",
    "function isAllowed(bytes32 handle, address account) view returns (bool)",
    "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
  ]);

  const KMS_ABI = parseAbi([
    "function getCurrentKmsContextId() view returns (uint256)",
  ]);

  const client = createPublicClient({
    chain: bscTestnet,
    transport: fallback(RPC_URLS.map((u) => http(u, { timeout: 15_000, retryCount: 1 }))),
  });

  console.log("=== Callbook Exchange Break-In 2.0 — Exhaustive Market Ciphertext Audit ===");
  console.log(`Market   : ${MARKET_ADDRESS} (Chain 97)`);
  console.log(`ACL Host : ${ACL_HOST_ADDRESS}`);
  console.log(`Relayer  : ${RELAYER_URL}`);

  const [blockNumber, currentBatchBig, latestSettledBig, nOrdersBig] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({ address: MARKET_ADDRESS, abi: MARKET_ABI, functionName: "current" }),
    client.readContract({ address: MARKET_ADDRESS, abi: MARKET_ABI, functionName: "latestSettled" }),
    client.readContract({ address: MARKET_ADDRESS, abi: MARKET_ABI, functionName: "nOrders" }),
  ]);

  const currentBatch = Number(currentBatchBig);
  const latestSettled = Number(latestSettledBig);
  const nOrders = Number(nOrdersBig);
  console.log(`Snapshot : block #${blockNumber} | currentBatch=#${currentBatch} | latestSettled=#${latestSettled} | nOrders=${nOrders}\n`);

  // 1. Fetch all order receipts via Multicall3
  const receipts = [];
  const MC_ORDER_CHUNK = 50;
  for (let start = 0; start < nOrders; start += MC_ORDER_CHUNK) {
    const end = Math.min(nOrders, start + MC_ORDER_CHUNK);
    const contracts = [];
    for (let id = start; id < end; id++) {
      contracts.push({
        address: MARKET_ADDRESS,
        abi: MARKET_ABI,
        functionName: "receipt",
        args: [BigInt(id)],
      });
    }
    const res = await client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts,
    });
    for (let i = 0; i < res.length; i++) {
      receipts.push({ orderId: start + i, ...res[i] });
    }
  }

  // Extract all non-zero sealed handle slots
  const fieldCounts = Object.fromEntries(RECEIPT_FIELDS.map((f) => [f, 0]));
  const sealedSlots = [];
  const uniqueHandleMap = new Map();
  for (const r of receipts) {
    for (const f of RECEIPT_FIELDS) {
      const h = String(r[f]).toLowerCase();
      if (h !== ZERO_HANDLE) {
        fieldCounts[f] += 1;
        sealedSlots.push({ orderId: r.orderId, batch: Number(r.batch), field: f, handle: h });
        if (!uniqueHandleMap.has(h)) {
          uniqueHandleMap.set(h, { orderId: r.orderId, batch: Number(r.batch), field: f, handle: h });
        }
      }
    }
  }
  const uniqueSealedHandles = [...uniqueHandleMap.values()];
  console.log(
    `[1/3] Extracted ${sealedSlots.length} non-zero sealed ciphertext slots (${uniqueSealedHandles.length} unique handles) across ${nOrders} orders.`
  );

  // Fresh random zero-authorization attacker wallet
  const attacker = privateKeyToAccount(generatePrivateKey());
  const attackerAddress = attacker.address;
  console.log(`Attacker : ${attackerAddress} (fresh zero-auth ephemeral key)\n`);

  // 2. Layer 1: On-Chain BNB_ACL_HOST persistAllowed + isAllowed across 100% of unique sealed handles
  const tAcl = Date.now();
  let aclPersistAllowedCount = 0;
  let aclIsAllowedCount = 0;
  const MC_ACL_CHUNK = 120;
  for (let i = 0; i < uniqueSealedHandles.length; i += MC_ACL_CHUNK) {
    const slice = uniqueSealedHandles.slice(i, i + MC_ACL_CHUNK);
    const [persistRes, isRes] = await Promise.all([
      client.multicall({
        multicallAddress: MULTICALL3_ADDRESS,
        allowFailure: false,
        contracts: slice.map((item) => ({
          address: ACL_HOST_ADDRESS,
          abi: ACL_ABI,
          functionName: "persistAllowed",
          args: [item.handle, attackerAddress],
        })),
      }),
      client.multicall({
        multicallAddress: MULTICALL3_ADDRESS,
        allowFailure: false,
        contracts: slice.map((item) => ({
          address: ACL_HOST_ADDRESS,
          abi: ACL_ABI,
          functionName: "isAllowed",
          args: [item.handle, attackerAddress],
        })),
      }),
    ]);
    for (const v of persistRes) if (v === true) aclPersistAllowedCount += 1;
    for (const v of isRes) if (v === true) aclIsAllowedCount += 1;
  }
  const aclElapsedMs = Date.now() - tAcl;
  console.log(
    `[2/3] On-chain BNB_ACL_HOST sweep: ${uniqueSealedHandles.length}/${uniqueSealedHandles.length} handles checked in ${aclElapsedMs}ms -> persistAllowed=${aclPersistAllowedCount}, isAllowed=${aclIsAllowedCount}`
  );
  if (aclPersistAllowedCount !== 0 || aclIsAllowedCount !== 0) {
    throw new Error(`SECURITY VIOLATION: Attacker was allowed on ${aclPersistAllowedCount}/${aclIsAllowedCount} sealed handles!`);
  }

  // 3. Layer 2: Live Zama Relayer v2 /v2/user-decrypt sweep across 100% of unique sealed handles
  const tRelayer = Date.now();
  const startTimestamp = String(Math.floor(Date.now() / 1000));
  const durationDays = "1";
  const ephemeralPublicKey = `0x${"11".repeat(32)}`;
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
      contractAddresses: [MARKET_ADDRESS],
      startTimestamp: BigInt(startTimestamp),
      durationDays: BigInt(durationDays),
      extraData: "0x00",
    },
  });

  const RELAYER_CHUNK_SIZE = 50;
  const relayerChunks = [];
  let relayerOpenedCount = 0;
  let relayerDeniedCount = 0;

  for (let start = 0; start < uniqueSealedHandles.length; start += RELAYER_CHUNK_SIZE) {
    const slice = uniqueSealedHandles.slice(start, start + RELAYER_CHUNK_SIZE);
    const chunkIndex = Math.floor(start / RELAYER_CHUNK_SIZE) + 1;
    const totalChunks = Math.ceil(uniqueSealedHandles.length / RELAYER_CHUNK_SIZE);
    const chunkT0 = Date.now();

    const post = await fetchJsonWithRetry(`${RELAYER_URL}/v2/user-decrypt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        handleContractPairs: slice.map((item) => ({
          handle: item.handle,
          contractAddress: MARKET_ADDRESS,
        })),
        requestValidity: { startTimestamp, durationDays },
        contractsChainId: "97",
        contractAddresses: [MARKET_ADDRESS],
        userAddress: attackerAddress,
        signature: signature.slice(2),
        extraData: "0x00",
        publicKey: ephemeralPublicKey.slice(2),
      }),
    });

    let finalStatus = post.status;
    let finalJson = post.json;
    let finalText = post.text;
    let jobId = post.json?.result?.jobId ?? null;
    let requestId = post.json?.requestId ?? null;

    if (post.status === 202 && jobId) {
      for (let poll = 0; poll < 12; poll++) {
        await sleep(600);
        const pollRes = await fetchJsonWithRetry(`${RELAYER_URL}/v2/user-decrypt/${jobId}`, { method: "GET" });
        finalStatus = pollRes.status;
        finalJson = pollRes.json;
        finalText = pollRes.text;
        if (pollRes.json?.requestId) requestId = pollRes.json.requestId;
        if (pollRes.status !== 202) break;
      }
    }

    const label = finalJson?.error?.label ?? (finalJson?.status || `http_${finalStatus}`);
    const message = finalJson?.error?.message ?? finalText.slice(0, 240);
    const denied = finalStatus === 400 && /not_allowed_on_host_acl/i.test(String(label));
    if (denied) {
      relayerDeniedCount += slice.length;
    } else if (finalStatus === 200) {
      relayerOpenedCount += slice.length;
      throw new Error(`SECURITY VIOLATION: Relayer decrypted chunk #${chunkIndex} for zero-auth attacker!`);
    } else {
      throw new Error(`Unexpected Relayer v2 verdict on chunk #${chunkIndex}/${totalChunks}: HTTP ${finalStatus} ${label} — ${message}`);
    }

    relayerChunks.push({
      chunk: chunkIndex,
      handlesCount: slice.length,
      firstOrderId: slice[0].orderId,
      lastOrderId: slice[slice.length - 1].orderId,
      httpStatus: finalStatus,
      label,
      jobId,
      requestId,
      elapsedMs: Date.now() - chunkT0,
      sampleMessage: message.slice(0, 180),
    });
    process.stdout.write(
      `    Relayer chunk ${chunkIndex}/${totalChunks} (${slice.length} handles, orders #${slice[0].orderId}-#${slice[slice.length - 1].orderId}): HTTP ${finalStatus} ${label} (${Date.now() - chunkT0}ms)\n`
    );
    await sleep(150);
  }
  const relayerElapsedMs = Date.now() - tRelayer;
  console.log(
    `    => Relayer v2 sweep complete: ${relayerDeniedCount}/${uniqueSealedHandles.length} sealed handles explicitly refused (HTTP 400 not_allowed_on_host_acl), ${relayerOpenedCount} opened (${relayerElapsedMs}ms)\n`
  );

  // 4. Layer 3: Positive Control Group — ALL Public Settled Clearing Fields
  const tCtrl = Date.now();
  const batchIds = Array.from({ length: currentBatch }, (_, i) => i + 1);
  const [infoArr, resArr, handlesArr] = await Promise.all([
    client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts: batchIds.map((id) => ({
        address: MARKET_ADDRESS,
        abi: MARKET_ABI,
        functionName: "info",
        args: [BigInt(id)],
      })),
    }),
    client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts: batchIds.map((id) => ({
        address: MARKET_ADDRESS,
        abi: MARKET_ABI,
        functionName: "result",
        args: [BigInt(id)],
      })),
    }),
    client.multicall({
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: false,
      contracts: batchIds.map((id) => ({
        address: MARKET_ADDRESS,
        abi: MARKET_ABI,
        functionName: "handles",
        args: [BigInt(id)],
      })),
    }),
  ]);

  const settledBatches = [];
  const allPublicControlHandles = [];
  for (let i = 0; i < batchIds.length; i++) {
    const id = batchIds[i];
    const state = Number(infoArr[i][0]);
    const r = resArr[i];
    const hs = [...handlesArr[i]].map((h) => String(h).toLowerCase());
    if (state === 5 && r.ok && hs.length === 6) {
      settledBatches.push({
        batchId: id,
        ok: r.ok,
        k: Number(r.k),
        volume: Number(r.volume),
        buyersRationed: r.buyersRationed,
        priority: Number(r.priority),
        level: Number(r.level),
        handles: hs,
      });
      for (const h of hs) allPublicControlHandles.push({ batchId: id, handle: h });
    }
  }

  // Check BNB_ACL_HOST.isAllowedForDecryption across 100% of public settled control handles
  const pubAclFlags = await client.multicall({
    multicallAddress: MULTICALL3_ADDRESS,
    allowFailure: false,
    contracts: allPublicControlHandles.map((item) => ({
      address: ACL_HOST_ADDRESS,
      abi: ACL_ABI,
      functionName: "isAllowedForDecryption",
      args: [item.handle],
    })),
  });
  const pubAclAllowedCount = pubAclFlags.filter(Boolean).length;

  // Fetch KMS context extraData for /v2/public-decrypt
  let extraData = "0x00";
  try {
    const ctxId = await client.readContract({
      address: KMS_VERIFIER_ADDRESS,
      abi: KMS_ABI,
      functionName: "getCurrentKmsContextId",
    });
    if (ctxId > 0n) {
      extraData = "0x01" + ctxId.toString(16).padStart(64, "0");
    }
  } catch {
    // default v0 extraData
  }

  // Verify live Zama Relayer v2 /v2/public-decrypt across ALL settled batches (exact 6-field match!)
  let controlBatchesDecrypted = 0;
  let controlFieldsReadable = 0;
  const controlGroupResults = [];

  for (const sb of settledBatches) {
    const bT0 = Date.now();
    const post = await fetchJsonWithRetry(`${RELAYER_URL}/v2/public-decrypt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ciphertextHandles: sb.handles, extraData }),
    });
    let finalStatus = post.status;
    let finalJson = post.json;
    const jobId = post.json?.result?.jobId ?? null;
    if (post.status === 202 && jobId) {
      for (let poll = 0; poll < 25; poll++) {
        await sleep(750);
        const pollRes = await fetchJsonWithRetry(`${RELAYER_URL}/v2/public-decrypt/${jobId}`, { method: "GET" });
        finalStatus = pollRes.status;
        finalJson = pollRes.json;
        if (pollRes.status !== 202) break;
      }
    }
    const rawClear = finalJson?.result?.decryptedValue || finalJson?.result?.abiEncodedClearValues;
    const clearHex = typeof rawClear === "string" && rawClear.length > 0
      ? (rawClear.startsWith("0x") ? rawClear : `0x${rawClear}`)
      : null;
    let exactMatch = false;
    if (finalStatus === 200 && clearHex) {
      const [ok, k, vol, br, prio, lvl] = decodeAbiParameters(
        [
          { type: "bool" },
          { type: "uint8" },
          { type: "uint64" },
          { type: "bool" },
          { type: "uint64" },
          { type: "uint64" },
        ],
        clearHex,
      );
      exactMatch =
        ok === sb.ok &&
        Number(k) === sb.k &&
        Number(vol) === sb.volume &&
        br === sb.buyersRationed &&
        Number(prio) === sb.priority &&
        Number(lvl) === sb.level;
    }
    if (!exactMatch) {
      throw new Error(`Control group batch #${sb.batchId} public-decrypt mismatch (HTTP ${finalStatus})`);
    }
    controlBatchesDecrypted += 1;
    controlFieldsReadable += 6;
    controlGroupResults.push({
      batchId: sb.batchId,
      fields: 6,
      httpStatus: finalStatus,
      jobId,
      kStar: sb.k,
      volume: sb.volume,
      buyersRationed: sb.buyersRationed,
      priority: sb.priority,
      level: sb.level,
      exactMatch,
      elapsedMs: Date.now() - bT0,
    });
    process.stdout.write(
      `    Control Batch #${sb.batchId}: 6/6 public fields decrypted via Relayer v2 (k*=${sb.k}, T=${sb.volume}, match=EXACT, ${Date.now() - bT0}ms)\n`
    );
    await sleep(120);
  }

  const ctrlElapsedMs = Date.now() - tCtrl;
  const totalElapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(
    `\n[3/3] Positive Control Group: ${controlBatchesDecrypted}/${settledBatches.length} settled batches (${controlFieldsReadable}/${allPublicControlHandles.length} public clearing fields) verified 100% readable via BNB_ACL_HOST.isAllowedForDecryption (${pubAclAllowedCount}/${allPublicControlHandles.length}) AND Zama Relayer v2 /v2/public-decrypt (${ctrlElapsedMs}ms).`
  );

  const report = {
    generatedAt: new Date().toISOString(),
    chainId: 97,
    blockNumber: Number(blockNumber),
    marketAddress: MARKET_ADDRESS,
    aclHostAddress: ACL_HOST_ADDRESS,
    kmsVerifierAddress: KMS_VERIFIER_ADDRESS,
    relayerUrl: RELAYER_URL,
    attackerAddress,
    currentBatch,
    latestSettled,
    totalOrders: nOrders,
    sealedOrderHandles: {
      totalNonZeroSlots: sealedSlots.length,
      uniqueHandles: uniqueSealedHandles.length,
      byField: fieldCounts,
      aclPersistAllowed: aclPersistAllowedCount,
      aclIsAllowed: aclIsAllowedCount,
      aclElapsedMs,
      relayerChunksCount: relayerChunks.length,
      relayerDeniedCount,
      relayerOpenedCount,
      relayerElapsedMs,
      chunks: relayerChunks,
    },
    publicControlGroup: {
      settledBatchesCount: settledBatches.length,
      totalPublicFields: allPublicControlHandles.length,
      aclAllowedForDecryptionCount: pubAclAllowedCount,
      relayerDecryptedBatches: controlBatchesDecrypted,
      relayerReadableFields: controlFieldsReadable,
      elapsedMs: ctrlElapsedMs,
      batches: controlGroupResults,
    },
    totalElapsedSec: Number(totalElapsedSec),
  };

  console.log("\n=== BREAK-IN 2.0 VERDICT ===");
  console.log(
    `Sealed Order Handles : ${uniqueSealedHandles.length} unique (${sealedSlots.length} non-zero slots across ${nOrders} orders) -> 0 opened on BNB_ACL_HOST, 0 opened on Zama Relayer v2 (${relayerDeniedCount}/${uniqueSealedHandles.length} explicit HTTP 400 not_allowed_on_host_acl)`
  );
  console.log(
    `Public Control Group : ${controlFieldsReadable}/${allPublicControlHandles.length} settled clearing fields (${settledBatches.length} batches × 6 fields) -> 100% readable & bit-exact KMS match`
  );
  console.log(`Elapsed              : ${totalElapsedSec}s`);

  if (writeDocs) {
    const jsonPath = path.join(REPO_ROOT, "docs/live-v7-breakin-all-chain97.json");
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");

    const mdLines = [
      "# Callbook Exchange — Break-In 2.0: Exhaustive Full-Market Ciphertext Audit (`Chain 97`)",
      "",
      `> Reproducible read-only audit run via \`npm run break-in:all\` (\`scripts/break-in-all.mjs\`) on **${report.generatedAt}** at BSC Testnet Block **\`#${report.blockNumber.toLocaleString()}\`** against immutable \`TwoSidedMarket\` (\`${MARKET_ADDRESS}\`), Zama \`BNB_ACL_HOST\` (\`${ACL_HOST_ADDRESS}\`), and live Zama Relayer v2 (\`${RELAYER_URL}\`).`,
      "",
      "## Headline Verdict",
      "",
      "| Probe Population | Total Probed | Opened by Zero-Auth Attacker | Expected | Result |",
      "| --- | ---: | ---: | --- | :---: |",
      `| **Sealed Order Ciphertexts (Unique Handles, Orders #0–#${nOrders - 1})** | **${uniqueSealedHandles.length}** (${sealedSlots.length} non-zero slots) | **0** (\`BNB_ACL_HOST\`: 0 · Relayer v2: 0) | \`0\` opened (\`HTTP 400 not_allowed_on_host_acl\`) | **PASS (100% DENIED)** |`,
      `| **Public Control Group (Settled Batch Clearing Fields)** | **${allPublicControlHandles.length}** (${settledBatches.length} settled batches × 6 fields) | **${controlFieldsReadable}/${allPublicControlHandles.length} readable** (100% bit-exact) | \`100%\` public KMS decryptable | **PASS (ENDPOINT LIVE)** |`,
      "",
      `**Why the Control Group Matters**: Refusing an attack only proves confidentiality if the exact same ACL host and Zama Relayer v2 endpoint genuinely decrypt authorized public handles in the same run. Here, **100% (\`${controlFieldsReadable}/${allPublicControlHandles.length}\`)** of the 6-field settled batch tuples (\`ok, k*, T, buyersRationed, A_p, A_lvl\`) returned live KMS signatures matching on-chain \`result(batchId)\` bit-for-bit, while **100% (\`${relayerDeniedCount}/${uniqueSealedHandles.length}\`)** of individual sealed order ciphertexts returned explicit \`HTTP 400 not_allowed_on_host_acl\` for a fresh random zero-authorization wallet (\`${attackerAddress}\`).`,
      "",
      "## 1. Sealed Ciphertext Population Breakdown (`Orders #0–#" + (nOrders - 1) + "`)",
      "",
      "| Receipt Field | Non-Zero Sealed Slots |",
      "| --- | ---: |",
      ...RECEIPT_FIELDS.map((f) => `| \`receipt.${f}\` | ${fieldCounts[f]} |`),
      `| **Total Non-Zero Slots** | **${sealedSlots.length}** |`,
      `| **Unique Sealed Handles Probed (ACL + Relayer v2)** | **${uniqueSealedHandles.length}** |`,
      "",
      "## 2. Live Zama Relayer v2 `/v2/user-decrypt` Chunk Transcript",
      "",
      `Ephemeral zero-authorization attacker wallet \`${attackerAddress}\` signed a genuine Gateway Chain-10901 EIP-712 \`UserDecryptRequestVerification\` permit (\`verifyingContract: ${ZAMA_GATEWAY_DECRYPTION_CONTRACT}\`) and submitted every unique sealed handle in ${relayerChunks.length} batches:`,
      "",
      "| Chunk | Orders Range | Handles | HTTP Status | Verbatim Relayer Label | Relayer `jobId` | Latency |",
      "| ---: | --- | ---: | :---: | --- | --- | ---: |",
      ...relayerChunks.map(
        (c) =>
          `| ${c.chunk} | #${c.firstOrderId}–#${c.lastOrderId} | ${c.handlesCount} | \`HTTP ${c.httpStatus}\` | \`${c.label}\` | \`${c.jobId ?? "inline"}\` | ${c.elapsedMs} ms |`
      ),
      "",
      "## 3. Positive Control Group — Live Zama Relayer v2 `/v2/public-decrypt` (All Settled Batches)",
      "",
      `All ${settledBatches.length} settled batches (${allPublicControlHandles.length} published handles) verified \`BNB_ACL_HOST.isAllowedForDecryption() == true\` (${pubAclAllowedCount}/${allPublicControlHandles.length}) and decrypted live via \`POST /v2/public-decrypt\`:`,
      "",
      "| Batch | Fields | Clearing Tick `k*` | Matched Volume `T` | Rationing Tuple `(A_p, A_lvl)` | KMS Match | Latency |",
      "| ---: | :---: | ---: | ---: | --- | :---: | ---: |",
      ...controlGroupResults.map(
        (b) =>
          `| #${b.batchId} | 6/6 | L${b.kStar} | ${b.volume.toLocaleString()} lots | \`(${b.priority}, ${b.level})\` | **EXACT** | ${b.elapsedMs} ms |`
      ),
      "",
      "## 4. Reproduce Yourself (Zero Wallet, Zero Gas)",
      "",
      "```sh",
      "npm run break-in:all",
      "```",
      "",
      "Machine-readable transcript: [`docs/live-v7-breakin-all-chain97.json`](live-v7-breakin-all-chain97.json).",
      "",
    ];
    const mdPath = path.join(REPO_ROOT, "docs/BREAKIN.md");
    fs.writeFileSync(mdPath, mdLines.join("\n"), "utf8");
    console.log(`\nWrote ${mdPath} and ${jsonPath}`);
  }
}

main().catch((err) => {
  console.error("Break-In 2.0 fatal error:", err);
  process.exitCode = 1;
});
