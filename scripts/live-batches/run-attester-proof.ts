/**
 * Live BSC Testnet (Chain 97) Verification Script for CallbookComplianceAttester:
 *   1. Discloses existing settled Order #5 (Batch #3, owned by demo-buyer-1) to CallbookComplianceAttester
 *      (zero redeployment of TwoSidedMarket!).
 *   2. Issues two 1-bit confidential attestations for an independent zero-fund verifier:
 *        - proveBestExecution(market, 5, verifier)   -> proves fill > 0 && limit (L20 $612) > k* (L17 $603)
 *        - proveFillAtLeast(market, 5, 50, verifier) -> proves fill (100 lots) >= 50 lots
 *   3. Verifies strict ACL isolation live on BNB_ACL_HOST:
 *        - persistAllowed(bestExecHandle, verifier) == true
 *        - persistAllowed(fillAtLeastHandle, verifier) == true
 *        - persistAllowed(order5.fill, verifier) == false
 *        - persistAllowed(order5.limit, verifier) == false
 *        - persistAllowed(bestExecHandle, stranger) == false
 *   4. Runs live EIP-712 userDecrypt from the independent zero-fund verifier to recover both 1-bit `true` proofs.
 *
 * Usage:
 *   DEMO_WALLETS_FILE=... ATTESTER_ADDRESS=0x... node scripts/live-batches/run-attester-proof.ts
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  fallback,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "../../apps/web/node_modules/viem/_esm/index.js";
import { generatePrivateKey, privateKeyToAccount } from "../../apps/web/node_modules/viem/_esm/accounts/index.js";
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
const ACL_HOST_ADDR = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as Address;
const ORDER_ID = BigInt(process.env.ATTEST_ORDER_ID || "5");
const MIN_GAS_PRICE = 100_000_000n;

const MARKET_ABI = parseAbi([
  "function viewers(uint256 id) view returns (address[])",
  "function disclose(uint256 id, address viewer) external",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
]);

const ATTESTER_ABI = parseAbi([
  "function proveBestExecution(address market, uint256 orderId, address verifier) external returns (bytes32)",
  "function proveFillAtLeast(address market, uint256 orderId, uint64 minLots, address verifier) external returns (bytes32)",
  "function attestationHandle(bytes32 attestationId) view returns (bytes32)",
  "function getAttestation(bytes32 attestationId) view returns ((address market, uint256 orderId, uint64 batchId, address owner, address verifier, uint8 kind, uint64 threshold, uint64 clearingPrice, uint64 issuedAtBlock, bytes32 passedHandle))",
  "event Attested(bytes32 indexed attestationId, address indexed market, uint256 indexed orderId, address owner, address verifier, uint8 kind, uint64 threshold, uint64 clearingPrice)",
]);

const ACL_ABI = parseAbi([
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
]);

const rpcTransport = fallback(RPC_URLS.map((u) => http(u, { timeout: 20_000, retryCount: 2 })));
const publicClient = createPublicClient({ chain: bscTestnet, transport: rpcTransport });

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function waitTx(hash: Hex, label: string) {
  const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rcpt.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (block ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

function unwrapBool(val: unknown): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "bigint") return val !== 0n;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "object" && val !== null && "value" in val) {
    return unwrapBool((val as { value: unknown }).value);
  }
  return Boolean(val);
}

async function main() {
  const demoWalletsFile = process.env.DEMO_WALLETS_FILE;
  const attesterAddr = process.env.ATTESTER_ADDRESS as Address | undefined;
  const outputFile = process.env.OUTPUT_PROOF_FILE || path.join(REPO_ROOT, "docs/live-v6-attester-proof-chain97.json");
  if (!demoWalletsFile || !fs.existsSync(demoWalletsFile)) throw new Error("DEMO_WALLETS_FILE is required.");
  if (!attesterAddr) throw new Error("ATTESTER_ADDRESS is required.");

  const wallets = JSON.parse(fs.readFileSync(demoWalletsFile, "utf8")) as {
    buyers: Array<{ label: string; privateKey: Hex; address: Address }>;
    auditor: { label: string; privateKey: Hex; address: Address };
    stranger: { label: string; privateKey: Hex; address: Address };
  };
  const owner = wallets.buyers[0]; // Owner of Order #5 (Batch #3)
  const strangerAddr = wallets.stranger.address;
  const verifierPk = generatePrivateKey();
  const verifierAcct = privateKeyToAccount(verifierPk);

  console.log("=== CallbookComplianceAttester Live Chain-97 1-Bit Proof Runner ===");
  console.log(`  Attester : ${attesterAddr}`);
  console.log(`  Order    : #${ORDER_ID} (owner ${owner.address})`);
  console.log(`  Verifier : ${verifierAcct.address} (fresh zero-fund verifier)`);

  const ownerWc = createWalletClient({
    account: privateKeyToAccount(owner.privateKey),
    chain: bscTestnet,
    transport: rpcTransport,
  });

  // 1. Disclose Order #5 to CallbookComplianceAttester if not already disclosed
  const existingViewers = await publicClient.readContract({
    address: MARKET_ADDR,
    abi: MARKET_ABI,
    functionName: "viewers",
    args: [ORDER_ID],
  });
  let discloseTx: Hex | null = null;
  if (!existingViewers.some((v) => v.toLowerCase() === attesterAddr.toLowerCase())) {
    const h = await ownerWc.writeContract({
      address: MARKET_ADDR,
      abi: MARKET_ABI,
      functionName: "disclose",
      args: [ORDER_ID, attesterAddr],
      gasPrice: await getGasPrice(),
    });
    await waitTx(h, `disclose(${ORDER_ID}, CallbookComplianceAttester)`);
    discloseTx = h;
  } else {
    console.log("  [skip] Order already disclosed to CallbookComplianceAttester.");
  }

  // 2. Issue 1-bit Best Execution attestation
  const bestExecTx = await ownerWc.writeContract({
    address: attesterAddr,
    abi: ATTESTER_ABI,
    functionName: "proveBestExecution",
    args: [MARKET_ADDR, ORDER_ID, verifierAcct.address],
    gas: 3_000_000n,
    gasPrice: await getGasPrice(),
  });
  const bestExecRcpt = await waitTx(bestExecTx, `proveBestExecution(market, ${ORDER_ID}, verifier)`);

  let bestExecAttId: Hex | null = null;
  for (const log of bestExecRcpt.logs) {
    if (log.address.toLowerCase() !== attesterAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: ATTESTER_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "Attested") {
        bestExecAttId = (dec.args as { attestationId: Hex }).attestationId;
      }
    } catch {
      // ignore
    }
  }
  if (!bestExecAttId) throw new Error("Failed to decode Attested event for proveBestExecution.");

  // 3. Issue 1-bit Fill-At-Least(50) attestation
  const fillAtLeastTx = await ownerWc.writeContract({
    address: attesterAddr,
    abi: ATTESTER_ABI,
    functionName: "proveFillAtLeast",
    args: [MARKET_ADDR, ORDER_ID, 50n, verifierAcct.address],
    gas: 3_000_000n,
    gasPrice: await getGasPrice(),
  });
  const fillAtLeastRcpt = await waitTx(fillAtLeastTx, `proveFillAtLeast(market, ${ORDER_ID}, 50, verifier)`);

  let fillAtLeastAttId: Hex | null = null;
  for (const log of fillAtLeastRcpt.logs) {
    if (log.address.toLowerCase() !== attesterAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: ATTESTER_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "Attested") {
        fillAtLeastAttId = (dec.args as { attestationId: Hex }).attestationId;
      }
    } catch {
      // ignore
    }
  }
  if (!fillAtLeastAttId) throw new Error("Failed to decode Attested event for proveFillAtLeast.");

  const [bestExecView, fillAtLeastView, orderRcpt] = await Promise.all([
    publicClient.readContract({ address: attesterAddr, abi: ATTESTER_ABI, functionName: "getAttestation", args: [bestExecAttId] }),
    publicClient.readContract({ address: attesterAddr, abi: ATTESTER_ABI, functionName: "getAttestation", args: [fillAtLeastAttId] }),
    publicClient.readContract({ address: MARKET_ADDR, abi: MARKET_ABI, functionName: "receipt", args: [ORDER_ID] }),
  ]);

  // 4. Verify live BNB_ACL_HOST isolation matrix
  const [
    verifierBestExecAllowed,
    verifierFillAtLeastAllowed,
    verifierRawFillAllowed,
    verifierRawLimitAllowed,
    strangerBestExecAllowed,
    ownerBestExecAllowed,
  ] = await Promise.all([
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [bestExecView.passedHandle, verifierAcct.address] }),
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [fillAtLeastView.passedHandle, verifierAcct.address] }),
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [orderRcpt.fill, verifierAcct.address] }),
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [orderRcpt.limit, verifierAcct.address] }),
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [bestExecView.passedHandle, strangerAddr] }),
    publicClient.readContract({ address: ACL_HOST_ADDR, abi: ACL_ABI, functionName: "persistAllowed", args: [bestExecView.passedHandle, owner.address] }),
  ]);

  console.log("  [ACL Isolation]", {
    verifierBestExecAllowed,
    verifierFillAtLeastAllowed,
    verifierRawFillAllowed,
    verifierRawLimitAllowed,
    strangerBestExecAllowed,
    ownerBestExecAllowed,
  });

  if (!verifierBestExecAllowed || !verifierFillAtLeastAllowed || verifierRawFillAllowed || verifierRawLimitAllowed || strangerBestExecAllowed) {
    throw new Error("Unexpected ACL isolation state!");
  }

  // 5. Run live 0-gas EIP-712 userDecrypt as the independent verifier (with coprocessor sync retry)
  const verifierWc = createWalletClient({
    account: verifierAcct,
    chain: bscTestnet,
    transport: rpcTransport,
  });
  const fheChain = { ...fheBscTestnet, network: RPC_URLS[0], relayerUrl: RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient: verifierWc,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 90_000 }) },
    }),
  );

  let bestExecutionClear = false;
  let fillAtLeastClear = false;
  let decryptMs = 0;
  try {
    const t0 = Date.now();
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        const res = await sdk.decryption.decryptValues(
          [
            { encryptedValue: bestExecView.passedHandle, contractAddress: attesterAddr },
            { encryptedValue: fillAtLeastView.passedHandle, contractAddress: attesterAddr },
          ],
          { timeout: 60_000 },
        );
        bestExecutionClear = unwrapBool(res[bestExecView.passedHandle]);
        fillAtLeastClear = unwrapBool(res[fillAtLeastView.passedHandle]);
        decryptMs = Date.now() - t0;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        console.log(`  [decrypt] attempt ${attempt}/6 waiting for coprocessor sync (${err instanceof Error ? err.message.slice(0, 80) : err})...`);
        await new Promise((r) => setTimeout(r, 8_000));
      }
    }
    if (lastErr) throw lastErr;
  } finally {
    sdk.dispose();
  }

  console.log(`  [userDecrypt] verifier recovered bestExecution=${bestExecutionClear}, fillAtLeast(50)=${fillAtLeastClear} in ${decryptMs}ms`);
  if (!bestExecutionClear || !fillAtLeastClear) {
    throw new Error(`Expected both 1-bit attestations to decrypt true, got best=${bestExecutionClear} fillAtLeast=${fillAtLeastClear}`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    chainId: 97,
    marketAddress: MARKET_ADDR,
    attesterAddress: attesterAddr,
    aclHostAddress: ACL_HOST_ADDR,
    orderId: Number(ORDER_ID),
    batchId: Number(bestExecView.batchId),
    clearingPriceUsd: Number(bestExecView.clearingPrice),
    owner: owner.address,
    verifier: verifierAcct.address,
    stranger: strangerAddr,
    discloseTx,
    bestExecution: {
      attestationId: bestExecAttId,
      txHash: bestExecTx,
      blockNumber: Number(bestExecRcpt.blockNumber),
      gasUsed: bestExecRcpt.gasUsed.toString(),
      passedHandle: bestExecView.passedHandle,
      verifierDecrypted: bestExecutionClear,
    },
    fillAtLeast50: {
      attestationId: fillAtLeastAttId,
      txHash: fillAtLeastTx,
      blockNumber: Number(fillAtLeastRcpt.blockNumber),
      gasUsed: fillAtLeastRcpt.gasUsed.toString(),
      minLots: 50,
      passedHandle: fillAtLeastView.passedHandle,
      verifierDecrypted: fillAtLeastClear,
    },
    aclIsolation: {
      verifierOnBestExecAttestation: verifierBestExecAllowed,
      verifierOnFillAtLeastAttestation: verifierFillAtLeastAllowed,
      verifierOnRawOrderFill: verifierRawFillAllowed,
      verifierOnRawOrderLimit: verifierRawLimitAllowed,
      strangerOnBestExecAttestation: strangerBestExecAllowed,
      ownerOnBestExecAttestation: ownerBestExecAllowed,
    },
    verifierDecryptMs: decryptMs,
  };

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(out, null, 2));
  console.log(`\n=== WRITTEN ATTESTER PROOF -> ${outputFile} ===`);
  process.exit(0);
}

main().catch((err) => {
  console.error("ATTESTER LIVE RUN FAILED:", err);
  process.exit(1);
});
