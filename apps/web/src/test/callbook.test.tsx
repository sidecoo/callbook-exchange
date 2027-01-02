import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters } from "viem";
import { App } from "../App";
import { ArchitectureProofBand } from "../components/ArchitectureProofBand";
import { CrackThisOrder } from "../components/CrackThisOrder";
import { GuestTradeSandbox } from "../components/GuestTradeSandbox";
import { LiveBreakInProbe } from "../components/LiveBreakInProbe";
import { LiveProofExplorer } from "../components/LiveProofExplorer";
import {
  ACL_HOST_ABI,
  CHAIN_56_ADDRESSES,
  CHAIN_97_ADDRESSES,
  COMPLIANCE_ATTESTER_ABI,
  CONFIDENTIAL_WBNB_ABI,
  PROTOCOL_CONSTANTS,
  TWO_SIDED_MARKET_ABI,
  WRAPPER_REGISTRY_ABI,
} from "../contracts/abi";
import {
  ACADEMIC_CITATIONS,
  ARCHITECTURE_BENCHMARK_MATRIX,
  BNB_FIVE_EXPOSURE_SURFACES,
  BSC_MAINNET_SANDWICH_CASE,
  CALLBOOK_ARCHITECTURE_SPECS,
  SIDECOO_AGENT_IDENTITY,
} from "../data/academicBenchmarks";
import { RECORDED_24_BATCHES, verifyConservation } from "../data/batches24";
import { getPeakHcuMetrics, HCU_LIMITS, PRODUCTION_HCU_MEASUREMENTS } from "../data/hcu";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
import { CHAIN_56_LIVE_DEPLOYMENT } from "../data/readiness";
import {
  classifyFactForActor,
  isCiphertextProtectedFact,
  REPO_EVIDENCE,
  REPO_VISIBILITY,
} from "../data/repoArtifacts";
import {
  decodeClearedBatchTuple,
  DEFAULT_DECRYPT_MAX_TOTAL_MS,
  isNonRetryableDecryptError,
  isTransientDecryptError,
  runDecryptWithRetry,
  ZERO_HANDLE,
  type BrowserFheSession,
  type DecryptRetryProgress,
} from "../lib/fheSdk";
import { detectWasmIsolation } from "../lib/isolation";
import {
  buildLadder,
  buildTicksFromOnChainPrices,
  computeLadderId,
  formatRawUsdc,
} from "../lib/ladder";
import { LAB_PRESETS, runCallbookClearing, simulateThreeVenues, type LabOrder } from "../lib/orderWatchingLab";
import * as walletLib from "../lib/wallet";
import {
  buildDelegateDecryptionTx,
  buildFundingHelperTxs,
  buildGrantViewerAccessTx,
  buildRevokeDelegationTx,
  buildSubmitOrderTx,
  clearRpcAndReadCaches,
  selectHealthyBscTestnetRpc,
  sendPreparedTransaction,
} from "../lib/wallet";
import { buildQrSvgData, generateQrMatrix } from "../lib/qrSvg";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(THIS_DIR, "../..");
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as { ethereum?: unknown }).ethereum;
});

describe("24-Batch Exact Conservation & HCU Envelope", () => {
  it("verifies 53,895 lots and 35,830,347 raw cUSDC conserved with 0 dust and 0 residue across 24 batches", () => {
    const summary = verifyConservation(RECORDED_24_BATCHES);
    expect(summary.totalBatches).toBe(24);
    expect(summary.settledCount).toBe(19);
    expect(summary.cancelledCount).toBe(5);
    expect(summary.totalBuyLots).toBe(53_895);
    expect(summary.totalSellLots).toBe(53_895);
    expect(summary.totalVolumeLots).toBe(53_895);
    expect(summary.totalQuotePaid).toBe(35_830_347);
    expect(summary.totalQuoteReceived).toBe(35_830_347);
    expect(summary.lotDiscrepancy).toBe(0);
    expect(summary.quoteDiscrepancy).toBe(0);
    expect(summary.totalBaseResidue).toBe(0);
    expect(summary.totalQuoteResidue).toBe(0);
    expect(summary.allExact).toBe(true);
  });

  it("detects conservation tampering when a single lot or quote unit is altered", () => {
    const tampered = RECORDED_24_BATCHES.map((b, i) =>
      i === 0 ? { ...b, sellLots: b.sellLots - 1 } : b
    );
    const summary = verifyConservation(tampered);
    expect(summary.allExact).toBe(false);
    expect(summary.lotDiscrepancy).toBe(1);
  });

  it("keeps every K=32 production operation strictly within <= 15M HCU and <= 4M depth", () => {
    const peak = getPeakHcuMetrics(PRODUCTION_HCU_MEASUREMENTS);
    expect(peak.allWithinSafetyEnvelope).toBe(true);
    expect(peak.maxHcu.hcu).toBe(14_713_032);
    expect(peak.maxHcu.hcu).toBeLessThanOrEqual(HCU_LIMITS.SAFETY_HCU_LINE);
    expect(peak.maxDepth.depth).toBe(3_682_064);
    expect(peak.maxDepth.depth).toBeLessThanOrEqual(HCU_LIMITS.SAFETY_DEPTH_LINE);
  });
});

describe("Ladder Generation Parity & On-Chain Preservation (RT-08)", () => {
  it("matches ContinuousBatchesTest K=32 tick prices for center=600 and center=612", () => {
    const grid600 = buildLadder(600, 32);
    expect(grid600).toHaveLength(32);
    expect(grid600[16]).toBe(600);
    expect(grid600[20]).toBe(612);
    expect(grid600[12]).toBe(588);
    for (let i = 1; i < grid600.length; i++) {
      expect(grid600[i]).toBeGreaterThan(grid600[i - 1]);
    }

    const grid612 = buildLadder(612, 32);
    expect(grid612[16]).toBe(612);
    expect(grid612[25]).toBe(639);
    expect(grid612[27]).toBe(645);

    const id = computeLadderId(600, grid600);
    expect(id).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("preserves exact on-chain non-32 or boundary-clamped prices without recomputing (RT-08)", () => {
    const boundaryPrices = [1, 2, 3, 4, 5, 6, 7, 8];
    const ticks = buildTicksFromOnChainPrices(boundaryPrices);
    expect(ticks).toHaveLength(8);
    expect(ticks.map((t) => t.price)).toEqual(boundaryPrices);
    expect(ticks[0].level).toBe(0);
    expect(ticks[7].level).toBe(7);
  });
});

describe("Unit Consistency & Formatting (RT-09)", () => {
  it("formats raw 6-decimal cUSDC with explicit unit and USD equivalent", () => {
    expect(formatRawUsdc(35_830_347)).toBe("35,830,347 raw cUSDC ($35.83)");
    expect(formatRawUsdc(50_000_000)).toBe("50,000,000 raw cUSDC ($50.00)");
    expect(formatRawUsdc(0)).toBe("0 raw cUSDC ($0.00)");
  });
});

describe("Order-Watching Lab Simulator (RT-12 Neutral FHE Baseline)", () => {
  it("enforces exact 0-dust conservation on prime rationing ratios and >=3 quorum", () => {
    const grid = buildLadder(600, 32);
    const primeOrders: LabOrder[] = [
      { id: "b1", trader: "B1", side: "buy", lots: 4, limitLevel: 16 },
      { id: "b2", trader: "B2", side: "buy", lots: 3, limitLevel: 16 },
      { id: "b3", trader: "B3", side: "buy", lots: 4, limitLevel: 16 },
      { id: "s1", trader: "S1", side: "sell", lots: 2, limitLevel: 16 },
      { id: "s2", trader: "S2", side: "sell", lots: 2, limitLevel: 16 },
      { id: "s3", trader: "S3", side: "sell", lots: 3, limitLevel: 16 },
    ];
    const res = runCallbookClearing(primeOrders, grid);
    expect(res.ok).toBe(true);
    expect(res.volume).toBe(7);
    expect(res.dust).toBe(0);

    const reversed = [...primeOrders].reverse();
    const resRev = runCallbookClearing(reversed, grid);
    expect(resRev.clearingPrice).toBe(res.clearingPrice);
    expect(resRev.volume).toBe(res.volume);
    expect(resRev.dust).toBe(0);

    const lowQuorum = runCallbookClearing(primeOrders.slice(1), grid);
    expect(lowQuorum.ok).toBe(false);
    expect(lowQuorum.volume).toBe(0);
  });

  it("keeps Callbook FHE neutral (no artificial counter-order gift) when toggling enableLatecomer (RT-12)", () => {
    const preset = LAB_PRESETS[0];
    const withLatecomer = simulateThreeVenues({ ...preset, enableLatecomer: true });
    const withoutLatecomer = simulateThreeVenues({ ...preset, enableLatecomer: false });
    expect(withLatecomer.callbookFhe.clearedVolumeLots).toBe(withoutLatecomer.callbookFhe.clearedVolumeLots);
    expect(withLatecomer.callbookFhe.focusExecutionPrice).toBe(withoutLatecomer.callbookFhe.focusExecutionPrice);
    expect(withLatecomer.callbookFhe.leakageBps).toBe(0);
    expect(withLatecomer.publicAmm.leakageQuoteUnits).toBeGreaterThan(0);
  });
});

describe("Wallet Chain-97 Guard, Operator Approvals & Fail-Closed Live Mode (RT-04)", () => {
  it("rejects sendPreparedTransaction when wallet is not on BSC Testnet chain 97 (e.g. chain 56 mainnet)", async () => {
    (window as { ethereum?: unknown }).ethereum = {
      request: vi.fn(async ({ method }: { method: string }) => {
        if (method === "eth_chainId") return "0x38"; // BSC Mainnet 56
        throw new Error(`Unexpected RPC method ${method}`);
      }),
    };

    await expect(
      sendPreparedTransaction("0x0000000000000000000000000000000000000001", {
        to: "0x0000000000000000000000000000000000000002",
        data: "0x1234",
      })
    ).rejects.toThrow(/chain 56.*chain 97/i);
  });

  it("encodes setOperator approvals for both cUSDCMock and cWBNB in buildFundingHelperTxs", () => {
    const txs = buildFundingHelperTxs({
      recipient: "0x0000000000000000000000000000000000000001",
      usdcAmountRaw: 50_000_000n,
      cwBnbAddress: "0x0000000000000000000000000000000000000002",
      nativeBnbWei: 100_000_000_000_000_000n,
      marketAddress: "0x0000000000000000000000000000000000000003",
    });
    expect(txs.approveOperatorQuote).not.toBeNull();
    expect(txs.approveOperatorBase).not.toBeNull();
    expect(txs.approveOperatorQuote?.data.startsWith("0x")).toBe(true);
    expect(txs.approveOperatorBase?.data.startsWith("0x")).toBe(true);
  });
});

describe("COOP / COEP Cross-Origin Isolation & Static Headers", () => {
  it("detects multi-thread WASM when crossOriginIsolated and SharedArrayBuffer are available", () => {
    const status = detectWasmIsolation({
      crossOriginIsolated: true,
      hasSharedArrayBuffer: true,
      hardwareConcurrency: 8,
    });
    expect(status.isolated).toBe(true);
    expect(status.mode).toBe("multi-thread");
    expect(status.threads).toBe(8);
  });

  it("gracefully degrades to single-thread WASM when crossOriginIsolated is false", () => {
    const status = detectWasmIsolation({
      crossOriginIsolated: false,
      hasSharedArrayBuffer: false,
      hardwareConcurrency: 4,
    });
    expect(status.isolated).toBe(false);
    expect(status.mode).toBe("single-thread");
    expect(status.threads).toBe(1);
    expect(status.detail).toContain("single-threaded WASM");
  });

  it("ships Cloudflare Pages public/_headers with COOP same-origin + COEP credentialless + strict CSP including Zama S3 & guest faucet", () => {
    const headersFile = fs.readFileSync(path.join(WEB_ROOT, "public/_headers"), "utf8");
    expect(headersFile).toContain("Cross-Origin-Opener-Policy: same-origin");
    expect(headersFile).toContain("Cross-Origin-Embedder-Policy: credentialless");
    expect(headersFile).toContain("Content-Security-Policy:");
    expect(headersFile).toContain("wasm-unsafe-eval");
    expect(headersFile).toContain("https://relayer.testnet.zama.org");
    expect(headersFile).toContain("https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com");
    expect(headersFile).toContain("https://callbook-faucet.sidecoo.com");
    expect(headersFile).toContain("X-Content-Type-Options: nosniff");
    expect(headersFile).toContain("X-Frame-Options: DENY");
  });
});

describe("Live Chain-97 Proofs Bundle (v1-v6) & Batch Tuple Decoding", () => {
  it("bundles Chain-97 Batches #3/#5/#7/#9/#11, Selective Disclosure D, Revocable IACL G, Rolling Ladder, 1-Bit Attester & v6 Dynamic MM", () => {
    expect(LIVE_CHAIN_97_PROOFS.chainId).toBe(97);
    expect(LIVE_CHAIN_97_PROOFS.batches).toHaveLength(5);
    expect(LIVE_CHAIN_97_PROOFS.totalDisclosedDemoOrders).toBe(68);
    expect(LIVE_CHAIN_97_PROOFS.separateTestOrdersCount).toBe(3);

    const [a, b, c, e, f] = LIVE_CHAIN_97_PROOFS.batches;
    expect(a.batchId).toBe(3);
    expect(a.result.ok).toBe(true);
    expect(a.result.volume).toBe(370);
    expect(a.handles).toHaveLength(6);
    expect(b.batchId).toBe(5);
    expect(b.result.volume).toBe(289);
    expect(b.result.level).toBe(447);
    expect(c.batchId).toBe(7);
    expect(c.finalState).toBe(4);
    expect(c.result.ok).toBe(false);
    expect(e.id).toBe("E");
    expect(e.batchId).toBe(9);
    expect(e.result.ok).toBe(true);
    expect(e.result.volume).toBe(170);
    expect(f.id).toBe("F");
    expect(f.batchId).toBe(11);
    expect(f.orders).toHaveLength(18);
    expect(f.result.volume).toBe(220);

    // v6 Compliance Attester v2 (immutable MARKET binding)
    const att = LIVE_CHAIN_97_PROOFS.complianceAttester;
    expect(att.attesterAddress).toBe("0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa");
    expect(att.bestExecution.verifierDecrypted).toBe(true);
    expect(att.fillAtLeast50.verifierDecrypted).toBe(true);
    expect(att.aclIsolation.verifierOnRawOrderFill).toBe(false);
    expect(att.aclIsolation.verifierOnRawOrderLimit).toBe(false);

    // v6 Endogenous Rolling Ladder (3 anchor batches >= 10,000 lots)
    const ladder = LIVE_CHAIN_97_PROOFS.rollingLadderProof;
    expect(ladder.anchorBatches).toHaveLength(3);
    expect(ladder.anchorBatches.map((x) => x.batchId)).toEqual([13, 15, 17]);
    expect(ladder.anchorBatches.every((x) => x.result.volume >= 10_000)).toBe(true);
    expect(ladder.postAnchorOpenedBatch.source).toBe(17);
    expect(ladder.postAnchorOpenedBatch.centerPrice).toBe(606);

    // v6 Dynamic CSPRNG Counterparty Challenge
    const v6Dyn = LIVE_CHAIN_97_PROOFS.v6DynamicChallenge;
    expect(v6Dyn.crossBatchHandleReuseCount).toBe(0);
    expect(v6Dyn.batches).toHaveLength(2);
    expect(v6Dyn.batches[0].batchId).toBe(20);
    expect(v6Dyn.batches[0].orderId).toBe(59);
    expect(v6Dyn.batches[0].publicAttackerBounds.maxFeasibleLots).toBe(2_523);
    expect(v6Dyn.batches[0].publicAttackerBounds.intervalWidthLots).toBe(2_522);
    expect(v6Dyn.batches[1].batchId).toBe(22);
    expect(v6Dyn.batches[1].publicAttackerBounds.maxFeasibleLots).toBe(1_337);
    expect(v6Dyn.batches[1].publicAttackerBounds.intervalWidthLots).toBe(1_336);

    const d = LIVE_CHAIN_97_PROOFS.disclosure;
    expect(d).not.toBeNull();
    expect(d!.orderId).toBe(5);
    expect(d!.aclChecksOnFillHandle).toMatchObject({ owner: true, auditor: true, stranger: false });
    expect(d!.ownerDecrypted).toEqual(d!.auditorDecrypted);
    expect(d!.priceImprovement.totalSavingsRawUsdc).toBe(900);

    const g = LIVE_CHAIN_97_PROOFS.revocableDelegation;
    expect(g).not.toBeNull();
    expect(g!.isHandleDelegatedAfterGrant).toBe(true);
    expect(g!.expirationAfterRevoke).toBe(0);
    expect(g!.isHandleDelegatedAfterRevoke).toBe(false);
    expect(ZERO_HANDLE).toBe(`0x${"00".repeat(32)}`);
  });

  it("decodes 6-field ABI-encoded KMS cleared batch tuples accurately and rejects malformed input", () => {
    const encoded = encodeAbiParameters(
      [
        { type: "bool" },
        { type: "uint8" },
        { type: "uint64" },
        { type: "bool" },
        { type: "uint64" },
        { type: "uint64" },
      ],
      [true, 17, 370n, true, 220n, 370n],
    );
    expect(decodeClearedBatchTuple(encoded)).toEqual({
      ok: true,
      k: 17,
      volume: 370,
      buyersRationed: true,
      priority: 220,
      level: 370,
    });
    expect(decodeClearedBatchTuple("0x1234")).toBeUndefined();
  });
});

describe("ABI Parity Against Deployed Solidity Contracts (Core + ComplianceAttester)", () => {
  it("matches every function name and constant in TwoSidedMarket, CallbookBook, ConfidentialWBNB & CallbookComplianceAttester", () => {
    const twoSidedSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/TwoSidedMarket.sol"), "utf8");
    const callbookSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/CallbookBook.sol"), "utf8");
    const cwBnbSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/ConfidentialWBNB.sol"), "utf8");
    const attesterSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/CallbookComplianceAttester.sol"), "utf8");
    const combinedMarketSrc = `${twoSidedSrc}\n${callbookSrc}`;

    const marketFnNames = TWO_SIDED_MARKET_ABI.map((item) => item.name);
    for (const fn of [
      "submitBuy",
      "submitSell",
      "disclose",
      "roll",
      "clearStep",
      "settle",
      "abort",
      "claim",
      "claimRefund",
      "claimShortfall",
      "withdraw",
      "info",
      "prices",
      "counts",
      "result",
      "handles",
      "receipt",
      "viewers",
    ]) {
      expect(marketFnNames).toContain(fn);
      expect(combinedMarketSrc).toContain(`function ${fn}(`);
    }

    expect(combinedMarketSrc).toContain(`BATCH_WINDOW = ${PROTOCOL_CONSTANTS.BATCH_WINDOW_SEC}`);
    expect(combinedMarketSrc).toContain(`MAX_FULL_CLAIM_BATCH = ${PROTOCOL_CONSTANTS.MAX_FULL_CLAIM_BATCH}`);
    expect(combinedMarketSrc).toContain(`MAX_RATIONED_CLAIM_BATCH = ${PROTOCOL_CONSTANTS.MAX_RATIONED_CLAIM_BATCH}`);
    expect(combinedMarketSrc).toContain(`DEFAULT_DEADLINE = ${PROTOCOL_CONSTANTS.DEFAULT_DEADLINE_SEC}`);
    expect(combinedMarketSrc).toContain("DEFAULT_MIN_ANCHOR_VOLUME = 10_000");
    expect(combinedMarketSrc).toContain("FEE = 1e14");

    const cwFnNames = CONFIDENTIAL_WBNB_ABI.map((item) => item.name);
    expect(cwFnNames).toContain("depositAndWrap");
    expect(cwBnbSrc).toContain("function depositAndWrap(address to)");

    const attesterFnNames = COMPLIANCE_ATTESTER_ABI.map((item) => item.name);
    for (const fn of ["proveBestExecution", "proveFillAtLeast", "getAttestation", "attestationHandle"]) {
      expect(attesterFnNames).toContain(fn);
      expect(attesterSrc).toContain(`function ${fn}(`);
    }
    expect(attesterFnNames).toContain("MARKET");
    expect(attesterSrc).toContain("address public immutable MARKET;");
    expect(attesterFnNames).toContain("totalAttestations");
    expect(attesterSrc).toContain("uint256 public totalAttestations;");

    const discloseTx = buildGrantViewerAccessTx(
      "0x0000000000000000000000000000000000000001",
      101n,
      "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
    );
    expect(discloseTx.data.startsWith("0x")).toBe(true);

    const buyTx = buildSubmitOrderTx({
      marketAddress: "0x0000000000000000000000000000000000000001",
      side: "buy",
      ladderId: `0x${"11".repeat(32)}`,
      maxBatchId: 2n,
      encryptedQuantity: `0x${"22".repeat(32)}`,
      encryptedLimit: `0x${"33".repeat(32)}`,
      inputProof: "0x1234",
    });
    expect(buyTx.value).toBe(PROTOCOL_CONSTANTS.ORDER_FEE_WEI);
    expect(buyTx.data.startsWith("0x")).toBe(true);
  });
});

describe("Repo Artifacts, Copy Hygiene & End-to-End 4-Tab v6 UI Rendering", () => {
  it("loads visibility.json and evidence.json and distinguishes FHE-protected vs network metadata (RT-12)", () => {
    expect(REPO_VISIBILITY.facts.length).toBeGreaterThanOrEqual(8);
    expect(REPO_EVIDENCE.length).toBeGreaterThanOrEqual(20);

    const orderSizeFact = REPO_VISIBILITY.facts.find((f) => f.fact.includes("Individual order size"));
    expect(orderSizeFact).toBeDefined();
    expect(isCiphertextProtectedFact(orderSizeFact!)).toBe(true);
    expect(classifyFactForActor(orderSizeFact!, "trader")).toBe("VISIBLE");
    expect(classifyFactForActor(orderSizeFact!, "trader_viewer")).toBe("GRANTED");
    expect(classifyFactForActor(orderSizeFact!, "public")).toBe("HIDDEN");

    const ipFact = REPO_VISIBILITY.facts.find((f) => f.fact.includes("Requester IP"));
    expect(ipFact).toBeDefined();
    expect(isCiphertextProtectedFact(ipFact!)).toBe(false);
  });

  it("contains zero marketing clichés, zero stale duration tags, zero 'Click Refresh' placeholders, and zero third-party trackers", () => {
    const srcDir = path.join(WEB_ROOT, "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "test") walk(full);
        } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
          files.push(full);
        }
      }
    };
    walk(srcDir);
    files.push(path.join(WEB_ROOT, "index.html"));

    const forbidden = [
      /co-authored-by/i,
      /revolutioniz/i,
      /game-chang/i,
      /delve into/i,
      /click refresh/i,
      /1 external buy/i,
      /Demo Video \(1:22\)/i,
      /google-analytics|googletagmanager|mixpanel|segment\.com|fonts\.googleapis/i,
      /\b(blindcross|oblivionpool|quietstrike|basaltcredit)\b/i,
      /全場唯一主網|only mainnet zama exchange|888\s*密文零破解|zero cracked/i,
    ];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      for (const rx of forbidden) {
        expect(content, `Forbidden pattern ${rx} found in ${file}`).not.toMatch(rx);
      }
    }

    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).not.toMatch(/全場唯一主網|only mainnet zama exchange|888\s*密文零破解|zero cracked/i);

    const evText = fs.readFileSync(path.join(REPO_ROOT, "evidence.json"), "utf8");
    expect(evText).not.toMatch(/1 external BUY/i);
  });

  it("matches THREAT-MODEL.md §1 cell-for-cell against visibility.json across all 10 facts x 9 actors", () => {
    const tm = fs.readFileSync(path.join(REPO_ROOT, "THREAT-MODEL.md"), "utf8");
    const section1Match = tm.match(/## 1\. What We Protect[\s\S]*?(?=\n## 2\.)/);
    expect(section1Match).not.toBeNull();

    const tableLines = section1Match![0]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("|") && l.endsWith("|"));

    expect(tableLines.length).toBe(2 + REPO_VISIBILITY.facts.length);

    const parseRow = (line: string) =>
      line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());

    const headerCells = parseRow(tableLines[0]);
    expect(headerCells.length).toBe(2 + REPO_VISIBILITY.actors.length);
    for (let a = 0; a < REPO_VISIBILITY.actors.length; a++) {
      expect(headerCells[a + 1]).toContain(`(\`${REPO_VISIBILITY.actors[a]}\`)`);
    }

    for (let i = 0; i < REPO_VISIBILITY.facts.length; i++) {
      const factObj = REPO_VISIBILITY.facts[i];
      const cells = parseRow(tableLines[i + 2]);
      expect(cells.length).toBe(2 + REPO_VISIBILITY.actors.length);
      expect(cells[0]).toBe(factObj.fact);
      expect(cells[cells.length - 1]).toBe(factObj.how);

      for (let a = 0; a < REPO_VISIBILITY.actors.length; a++) {
        const actor = REPO_VISIBILITY.actors[a];
        const expected = factObj.visible_to.includes(actor)
          ? "Visible"
          : factObj.granted_to?.includes(actor)
            ? "Granted"
            : "Hidden";
        expect(cells[a + 1], `Mismatch at fact[${i}] actor=${actor}`).toBe(expected);
      }
    }
  });

  it("opens on Trade by default with 4 streamlined tabs (Trade / Crack It / Proofs / How It Works) and fail-closed Live Submit", () => {
    render(<App />);

    expect(screen.getByText("Callbook Exchange")).toBeInTheDocument();
    expect(screen.queryByText(/FHE SDK Ready/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Trade size without showing size\. Try to break it\./i })
    ).toBeInTheDocument();
    expect(screen.getByText(/\+\$9\/BNB \(\+1\.47%\)/)).toBeInTheDocument();

    // Verify exactly 4 streamlined tabs
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    // Trading Desk is immediately available on default Trade view with fail-closed Live Submit
    expect(screen.getByText("32-Level Price Ladder")).toBeInTheDocument();
    expect(screen.getByDisplayValue(CHAIN_97_ADDRESSES.TwoSidedMarket)).toBeInTheDocument();
    expect(screen.getByDisplayValue(CHAIN_97_ADDRESSES.ConfidentialWBNB)).toBeInTheDocument();
    expect(screen.getByText("Live FHE SDK: Warming up")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Initialize @zama-fhe\/sdk \(Chain 97\)/i })).toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: /Live Submit Disabled/i });
    expect(submitBtn).toBeDisabled();

    // GitHub repo links present in TopBar & Footer
    const repoLinks = screen
      .getAllByRole("link")
      .filter((a) => a.getAttribute("href") === "https://github.com/sidecoo/callbook-exchange");
    expect(repoLinks.length).toBeGreaterThanOrEqual(2);

    // Switch to Recorded 24-Batch Replay mode -> manual replay stepping works cleanly
    fireEvent.click(screen.getByRole("button", { name: /Recorded 24-Batch Replay/i }));
    expect(screen.getByText("RECORDED 24-BATCH REPLAY")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2\. clearStep\(\)/i }));
    expect(screen.getByText(/Manual clearStep\(1\)/i)).toBeInTheDocument();

    // Tab 2: Crack It
    fireEvent.click(screen.getByRole("tab", { name: /Crack It/i }));
    expect(screen.getByRole("heading", { name: /Crack This Order/i })).toBeInTheDocument();
    expect(screen.getByText(/Legacy v5 Batch #9/i)).toBeInTheDocument();
    expect(screen.getByText(/Live v6 Batch #20/i)).toBeInTheDocument();

    // Tab 3: Proofs
    fireEvent.click(screen.getByRole("tab", { name: /Proofs/i }));
    expect(
      screen.getByRole("heading", { name: /Live BSC Testnet \(Chain 97\) On-Chain Proofs/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Endogenous Rolling Price-Ladder Discovery/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /1-Bit Best-Execution Attestation & 8-Probe Live ACL Isolation/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Scenario E · Batch #9/i)).toBeInTheDocument();
    expect(screen.getByText(/Scenario F · Batch #11/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Live On-Chain Forensic Diff/i })).toBeInTheDocument();

    // Tab 4: How It Works (Order-Watching Lab + Conservation/HCU + Visibility & Readiness)
    fireEvent.click(screen.getByRole("tab", { name: /How It Works/i }));
    expect(
      screen.getByRole("heading", { name: /Order-Watching Lab — Why Batching Needs FHE/i })
    ).toBeInTheDocument();
    expect(screen.getByText("53,895 lots")).toBeInTheDocument();
    expect(screen.getByText("35,830,347 raw cUSDC ($35.83)")).toBeInTheDocument();
    expect(screen.getByText("9.3%")).toBeInTheDocument();
    expect(screen.getByText("+60.1 BNB")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Selective Visibility — Who Sees What/i })).toBeInTheDocument();
    expect(screen.getByText(/10 tracked data surfaces across 9 actors/i)).toBeInTheDocument();
    expect(screen.queryByText(/audited data surfaces/i)).not.toBeInTheDocument();
    expect(screen.getAllByText("NOT VISIBLE").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: /Authorized Viewer \(disclose\)/i }));
    expect(screen.getAllByText("GRANTED (ACL)").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("heading", { name: /Revocable Auditor Delegation/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /BNB Chain Privacy Whitepaper — 5 Exposure Surfaces Alignment/i })).toBeInTheDocument();
  });
});

describe("v3 Selective Disclosure & Compliance Pack (IACL Delegation, Wrapper Registry, Goldsky, Academic & CI)", () => {
  it("encodes BNB_ACL_HOST delegateForUserDecryption & revokeDelegationForUserDecryption accurately", () => {
    const delegate = "0x9bF4dFD9e838490901dC9c74ACD3e66b8955Ef29" as const;
    const token = CHAIN_97_ADDRESSES.cUSDCMock as `0x${string}`;
    const grantTx = buildDelegateDecryptionTx(delegate, token, 1_800_000_000n);
    const revokeTx = buildRevokeDelegationTx(delegate, token);

    expect(grantTx.to).toBe(CHAIN_97_ADDRESSES.BNB_ACL_HOST);
    expect(revokeTx.to).toBe(CHAIN_97_ADDRESSES.BNB_ACL_HOST);
    expect(grantTx.data).toMatch(/^0x[0-9a-f]{200}$/);
    expect(revokeTx.data).toMatch(/^0x[0-9a-f]{136}$/);

    const aclFns = ACL_HOST_ABI.map((f) => f.name);
    expect(aclFns).toContain("delegateForUserDecryption");
    expect(aclFns).toContain("revokeDelegationForUserDecryption");
    expect(aclFns).toContain("getUserDecryptionDelegationExpirationDate");
    expect(aclFns).toContain("isHandleDelegatedForUserDecryption");

    const regFns = WRAPPER_REGISTRY_ABI.map((f) => f.name);
    expect(regFns).toContain("isConfidentialTokenValid");
    expect(CHAIN_97_ADDRESSES.ConfidentialTokenWrappersRegistry).toBe("0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43");
  });

  it("maps all 5 BNB Chain Exposure Surfaces, 5 peer-reviewed citations (excluding retracted papers), and sidecoo .ai identity", () => {
    expect(BNB_FIVE_EXPOSURE_SURFACES).toHaveLength(5);
    expect(ARCHITECTURE_BENCHMARK_MATRIX.length).toBeGreaterThanOrEqual(5);
    expect(ACADEMIC_CITATIONS).toHaveLength(5);
    const combinedCitations = JSON.stringify(ACADEMIC_CITATIONS);
    expect(combinedCitations).toContain("arXiv:2609.27100");
    expect(combinedCitations).toContain("arXiv:2610.12535");
    expect(combinedCitations).toContain("ACM EC '25");
    expect(combinedCitations).toContain("QJE");
    expect(combinedCitations).not.toContain("2607.02795");
    expect(SIDECOO_AGENT_IDENTITY.binanceAgentIdRank).toBe("#8");
    expect(SIDECOO_AGENT_IDENTITY.binancePioneerRank).toBe("#3");
  });

  it("ships Goldsky Turbo Pipeline v1.0.0 config, ZAMA_INTEGRATION.md, UPSTREAM-ZAMA-FHEVM-ISSUE.md, fhevm-lint.mjs, and GitHub Actions CI", () => {
    const pipeline = fs.readFileSync(path.join(REPO_ROOT, "goldsky/pipeline.yaml"), "utf8");
    expect(pipeline).toContain("dataset_name: zama.decrypted_transfers");
    expect(pipeline).toContain("chain_id: 97");
    expect(pipeline).toContain("0xbD875FBC6048461f703691793049Da082CeF9e78");
    expect(pipeline).toContain("0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4");

    const zamaDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/ZAMA_INTEGRATION.md"), "utf8");
    expect(zamaDoc).toContain("ConfidentialTokenWrappersRegistry");
    expect(zamaDoc).toContain("delegateForUserDecryption");
    expect(zamaDoc).toContain("zama.decrypted_transfers");

    const upstreamDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/UPSTREAM-ZAMA-FHEVM-ISSUE.md"), "utf8");
    expect(upstreamDoc).toContain("R-007");
    expect(upstreamDoc).toContain("R-006");
    expect(upstreamDoc).toContain("R-002");

    const ci = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("forge test");
    expect(ci).toContain("fhevm-lint.mjs");
    expect(ci).toContain("npm test");

    const skill = fs.readFileSync(path.join(WEB_ROOT, "public/skill.md"), "utf8");
    expect(skill).toContain("sidecoo.ai");
    expect(skill).toContain("Pioneer **#3**");
    expect(skill).toContain("CallbookComplianceAttester");
  });
});

describe("v4 Coprocessor-Lag Resilient Decrypt & Zero-Wallet Sample Encryption", () => {
  it("retries transient Zama testnet coprocessor lag with plain-language progress callbacks up to 6 minutes cap", async () => {
    expect(DEFAULT_DECRYPT_MAX_TOTAL_MS).toBe(360_000);
    expect(isTransientDecryptError(new Error("Zama testnet coprocessor request timed out after 45s."))).toBe(true);
    expect(isTransientDecryptError(Object.assign(new Error("Service Unavailable"), { status: 503 }))).toBe(true);
    expect(isTransientDecryptError(new Error("HTTP 404 ciphertext handle not ready"))).toBe(true);

    const progressEvents: DecryptRetryProgress[] = [];
    const sleepDelays: number[] = [];
    let calls = 0;

    const { result, attempts } = await runDecryptWithRetry(
      async () => {
        calls += 1;
        if (calls <= 2) {
          throw new Error("503 Zama testnet coprocessor syncing handle");
        }
        return "0xdeadbeef";
      },
      {
        backoffMs: [5_000, 10_000, 15_000, 25_000, 35_000, 45_000],
        sleep: async (ms) => {
          sleepDelays.push(ms);
        },
        onProgress: (p) => progressEvents.push(p),
      },
    );

    expect(result).toBe("0xdeadbeef");
    expect(attempts).toBe(3);
    expect(sleepDelays).toEqual([5_000, 10_000]);
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0].message).toMatch(/Waiting for Zama testnet coprocessor\.\.\. retry 1\/6, elapsed \d+s/);
    expect(progressEvents[1].message).toMatch(/Waiting for Zama testnet coprocessor\.\.\. retry 2\/6, elapsed \d+s/);
  });

  it("fails fast immediately (zero retries) on ACL, NotEntitled, 401, 403, and user wallet rejection errors", async () => {
    const fatalErrors = [
      Object.assign(new Error("Account not entitled to decrypt handle"), { name: "NotEntitledError" }),
      Object.assign(new Error("Unauthorized"), { status: 401 }),
      Object.assign(new Error("Forbidden"), { status: 403 }),
      Object.assign(new Error("User rejected the request"), { code: 4001 }),
      new Error("BNB_ACL_HOST persistAllowed returned false"),
    ];

    for (const fatal of fatalErrors) {
      expect(isNonRetryableDecryptError(fatal)).toBe(true);
      expect(isTransientDecryptError(fatal)).toBe(false);

      let calls = 0;
      const sleepSpy = vi.fn(async () => undefined);
      const progressSpy = vi.fn();
      await expect(
        runDecryptWithRetry(
          async () => {
            calls += 1;
            throw fatal;
          },
          { sleep: sleepSpy, onProgress: progressSpy },
        ),
      ).rejects.toThrow();

      expect(calls).toBe(1);
      expect(sleepSpy).not.toHaveBeenCalled();
      expect(progressSpy).not.toHaveBeenCalled();
    }
  });

  it("encrypts sample orders live inside GuestTradeSandbox without a wallet and proves 0 B calldata delta", async () => {
    const fakeSession: BrowserFheSession = {
      sdkVersion: "@zama-fhe/sdk@3.9.2",
      chainId: 97,
      relayerUrl: "https://relayer.testnet.zama.org",
      signerAddress: null,
      initMs: 320,
      usedCachedKey: true,
      encryptOrder: vi.fn(async ({ lots, limitLevel }) => ({
        encryptedQuantity: `0x${String(lots).padStart(64, "a")}` as `0x${string}`,
        encryptedLimit: `0x${String(limitLevel).padStart(64, "b")}` as `0x${string}`,
        inputProof: `0x${"cd".repeat(260)}` as `0x${string}`,
        encryptMs: 842,
      })),
      publicDecrypt: vi.fn(),
      userDecryptHandles: vi.fn(),
      clearPermits: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };

    render(
      <GuestTradeSandbox
        fheSession={fakeSession}
        liveFheSdkStatus="ready"
        fhePreloaded={true}
        onEnsureFheSession={async () => fakeSession}
        onJumpToCrackIt={() => {}}
        onJumpToProofs={() => {}}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Trade size without showing size\. Try to break it\./i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Encrypt Sample Only/i }));
    expect(await screen.findByText("842 ms")).toBeInTheDocument();
    expect(screen.getByText("484 B")).toBeInTheDocument();

    // Change sample size & encrypt again -> confirms 0 B delta invariant live
    fireEvent.click(screen.getByRole("button", { name: "300 lots" }));
    fireEvent.click(screen.getByRole("button", { name: /Encrypt Sample Only/i }));
    expect(await screen.findByText("484 B (0 B delta)")).toBeInTheDocument();
    expect(fakeSession.encryptOrder).toHaveBeenCalledTimes(2);
  });

  it("ships root package.json with verify:live script pointing to scripts/verify-live.mjs", () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    expect(rootPkg.scripts["verify:live"]).toBe("node scripts/verify-live.mjs");
    expect(fs.existsSync(path.join(REPO_ROOT, "scripts/verify-live.mjs"))).toBe(true);
  });
});

describe("v5/v6 Honest Attribution, Crack This Order Challenge, 8-Probe ACL & SELL Tick Auto-Align", () => {
  it("renders 'Separate Test Wallet (Ours)' and accurate boundary-aggregate wording without 'institutional' overclaims", () => {
    render(<LiveProofExplorer fheSession={null} liveFheSdkStatus="unloaded" />);
    expect(screen.getAllByText(/Separate Test Wallet \(Ours\)/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/External Testnet Orders/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/institutional/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Only clearing-boundary aggregates/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run 8-Probe Live ACL Matrix/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Attempt Unauthorized Decrypt/i })).toBeInTheDocument();

    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).not.toMatch(/External Testnet Orders/i);
    expect(readme).not.toMatch(/\binstitutional\b/i);
    expect(readme).toContain("Separate test wallet (ours)");
    expect(readme).toContain("Local FHEVM Meter");
    expect(readme).toContain("Zama Developer Program Season 6");
  });

  it("proves v5 Batch #9 subtraction (130-80=50) vs v6 uncrackable interval + deferred validation & owner reveal in CrackThisOrder", () => {
    render(<CrackThisOrder />);

    // Left: v5 flaw disclosure
    fireEvent.click(screen.getByRole("button", { name: /Run v5 Subtraction/i }));
    expect(screen.getByText(/EXACT EXTRACTION CONFIRMED/i)).toBeInTheDocument();

    // Right: deferred validation only fires after interaction
    const guessInput = screen.getByLabelText(/Your Guess for Order #59 Size/i);
    expect(guessInput).toHaveAttribute("aria-invalid", "false");

    fireEvent.click(screen.getByRole("button", { name: /Try to Crack It/i }));
    expect(guessInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Please enter a whole integer/i)).toBeInTheDocument();

    // Valid guess displays public feasibility interval without leaking secret
    fireEvent.change(guessInput, { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: /Try to Crack It/i }));
    expect(guessInput).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText(/Public Feasibility Check for Guess = 250 lots/i)).toBeInTheDocument();
    expect(screen.getByText(/\[1, 2,523\] lots/i)).toBeInTheDocument();

    // Owner voluntarily reveals private EIP-712 decrypted receipt
    fireEvent.click(screen.getByRole("button", { name: /Reveal Owner Receipt/i }));
    expect(screen.getByText(/True Order Size:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/175 lots/i).length).toBeGreaterThanOrEqual(2);
  });

  it("auto-aligns Trading Desk limit tick to L15 on SELL and L20 on BUY unless manually edited", () => {
    render(<App />);

    const limitSelect = screen.getByLabelText(/Limit Price Level/i) as HTMLSelectElement;
    const buyBtn = screen.getByRole("button", { name: /Buy cWBNB \(submitBuy\)/i });
    const sellBtn = screen.getByRole("button", { name: /Sell cWBNB \(submitSell\)/i });

    expect(limitSelect.value).toBe("20");

    fireEvent.click(sellBtn);
    expect(limitSelect.value).toBe("15");

    fireEvent.click(buyBtn);
    expect(limitSelect.value).toBe("20");

    fireEvent.change(limitSelect, { target: { value: "18" } });
    expect(limitSelect.value).toBe("18");

    fireEvent.click(sellBtn);
    expect(limitSelect.value).toBe("18");

    fireEvent.click(buyBtn);
    expect(limitSelect.value).toBe("18");
  });

  it("executes Live Relayer Break-In Probe on Order #5 and contrasts HTTP 400 not_allowed_on_host_acl against 1-bit Attester v2", async () => {
    vi.spyOn(walletLib, "runLiveRelayerBreakInProbe").mockResolvedValue({
      orderId: 5,
      attackerAddress: "0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20",
      marketAddress: CHAIN_97_ADDRESSES.TwoSidedMarket as `0x${string}`,
      aclHostAddress: CHAIN_97_ADDRESSES.BNB_ACL_HOST as `0x${string}`,
      aclElapsedMs: 214,
      aclChecks: [
        {
          field: "fill",
          label: "Encrypted Fill (euint64)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.fill,
          persistAllowed: false,
        },
        {
          field: "limit",
          label: "Encrypted Limit (euint8)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.limit,
          persistAllowed: false,
        },
        {
          field: "q",
          label: "Encrypted Size q (euint64)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.q,
          persistAllowed: false,
        },
      ],
      relayer: {
        endpoint: "https://relayer.testnet.zama.org/v2/user-decrypt",
        httpStatus: 400,
        jobId: "e6d3c252-10e4-4f49-96c4-73738219af60",
        requestId: "b44f33df-6a13-4946-80a2-f3cd218735a2",
        errorLabel: "not_allowed_on_host_acl",
        rawMessage:
          "Not allowed on host ACL: ACL check failed for 3 handle(s): check=isAllowed(user 0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20)",
        elapsedMs: 1429,
      },
      attesterContrast: {
        attesterAddress: CHAIN_97_ADDRESSES.CallbookComplianceAttester as `0x${string}`,
        boundMarket: CHAIN_97_ADDRESSES.TwoSidedMarket as `0x${string}`,
        marketMatchesCanonical: true,
        verifierAddress: LIVE_CHAIN_97_PROOFS.complianceAttester.verifier,
        bestExecHandle: LIVE_CHAIN_97_PROOFS.complianceAttester.bestExecution.passedHandle,
        verifierAllowedOn1Bit: true,
        verifierAllowedOnRawFill: false,
        verifierAllowedOnRawLimit: false,
        attackerAllowedOn1Bit: false,
      },
      totalElapsedMs: 1643,
    });

    render(<LiveBreakInProbe />);

    fireEvent.click(
      screen.getByRole("button", { name: /Try to Break Into Order #5 \(Live Zama ACL \+ Relayer Probe\)/i })
    );

    expect(await screen.findByText(/ATTACK REFUSED LIVE/i)).toBeInTheDocument();
    expect(screen.getAllByText(/not_allowed_on_host_acl/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/HTTP 400/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/false \(DENIED\)/i)).toHaveLength(3);
    expect(screen.getByText(/IMMUTABLE MATCH/i)).toBeInTheDocument();
    expect(screen.getByText(/true \(ALLOWED\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/false \(ACL DENIED\)/i)).toHaveLength(3);
  });

  it("renders real BSC Mainnet PancakeSwap V2 sandwich trace (Block 139,925,428) and Callbook Architecture Spec Sheet", () => {
    expect(BSC_MAINNET_SANDWICH_CASE.blockNumber).toBe(139_925_428);
    expect(BSC_MAINNET_SANDWICH_CASE.formulaResidualWei).toBe(0);
    expect(CALLBOOK_ARCHITECTURE_SPECS).toHaveLength(6);

    render(<ArchitectureProofBand />);

    expect(screen.getByText(/PancakeSwap V2 \(GOAT \/ WBNB\)/i)).toBeInTheDocument();
    expect(screen.getByText(/-730\.9 bps/i)).toBeInTheDocument();
    expect(screen.getByText(/\+788\.5 bps/i)).toBeInTheDocument();
    expect(screen.getByText(/Zero External Oracles/i)).toBeInTheDocument();
    expect(screen.getByText(/1,024 orders\/side cap/i)).toBeInTheDocument();
    expect(screen.getByText(/20\/20 unique CSPRNG input handles/i)).toBeInTheDocument();

    const forensicDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/FORENSIC-TRACE-REPORT.md"), "utf8");
    expect(forensicDoc).toContain("139,925,428");
    expect(forensicDoc).toContain("not_allowed_on_host_acl");
    expect(forensicDoc).toContain("10901");
    expect(forensicDoc).toContain("0xf8806a8F6fE0eA464FE9638b9d53716Cb1240FAa");
  });
});

describe("V7 Free Wave + Chain-56 Readiness (Multi-RPC, Break-In 2.0, Guest Sell, Offline QR, Chain-56 Fork)", () => {
  it("rotates past AdGuard/HTML-blocked RPCs and selects the first healthy Chain-97 JSON-RPC endpoint", async () => {
    clearRpcAndReadCaches();
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("bsc-testnet.bnbchain.org")) {
        return new Response("<html>Blocked by DNS filter</html>", { status: 200 });
      }
      if (url.includes("prebsc-1")) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x61" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const chosen = await selectHealthyBscTestnetRpc(undefined, mockFetch as unknown as typeof fetch);
    expect(seenUrls[0]).toBe("https://bsc-testnet.bnbchain.org");
    expect(chosen).toBe("https://data-seed-prebsc-2-s1.bnbchain.org:8545");
    clearRpcAndReadCaches();
  });

  it("supports Guest Sell (submitSell) tick auto-align, quantity cap, local Sell FHE encryption, and Offline SVG QR Invite", async () => {
    const fakeSession: BrowserFheSession = {
      sdkVersion: "@zama-fhe/sdk@3.9.2",
      chainId: 97,
      relayerUrl: "https://relayer.testnet.zama.org",
      signerAddress: null,
      initMs: 280,
      usedCachedKey: true,
      encryptOrder: vi.fn(async ({ lots, limitLevel }) => ({
        encryptedQuantity: `0x${String(lots).padStart(64, "c")}` as `0x${string}`,
        encryptedLimit: `0x${String(limitLevel).padStart(64, "d")}` as `0x${string}`,
        inputProof: `0x${"ef".repeat(260)}` as `0x${string}`,
        encryptMs: 710,
      })),
      publicDecrypt: vi.fn(),
      userDecryptHandles: vi.fn(),
      clearPermits: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };

    render(
      <GuestTradeSandbox
        fheSession={fakeSession}
        liveFheSdkStatus="ready"
        fhePreloaded={true}
        onEnsureFheSession={async () => fakeSession}
        onJumpToCrackIt={() => {}}
        onJumpToProofs={() => {}}
      />,
    );

    // Above-the-fold Break-In 2.0 badge & honest Modeled Benchmark label
    expect(screen.getByText(/888 sealed values · 0 opened/i)).toBeInTheDocument();
    expect(screen.getByText(/78\/78 public control fields verified/i)).toBeInTheDocument();
    expect(screen.getByText(/Modeled Benchmark \(Simulated, Not Live Trades\)/i)).toBeInTheDocument();

    // Switch Guest Sandbox to Sell cWBNB -> limit auto-aligns to tick 15 & encrypts 484 B submitSell calldata
    const limitSelect = screen.getByLabelText(/Guest order limit price/i) as HTMLSelectElement;
    expect(limitSelect.value).toBe("20");
    fireEvent.click(screen.getByRole("button", { name: /Guest Sell cWBNB/i }));
    expect(limitSelect.value).toBe("15");

    fireEvent.click(screen.getByRole("button", { name: /Encrypt Sample Only/i }));
    expect(await screen.findByText(/Encoded Calldata \(SELL\)/i)).toBeInTheDocument();
    expect(screen.getByText("484 B")).toBeInTheDocument();

    // Open shareable Batch Invite Link + Offline SVG QR panel
    fireEvent.click(screen.getByRole("button", { name: /Invite Trader \(Link \+ QR\)/i }));
    const inviteInput = screen.getByLabelText(/Shareable batch invite URL/i) as HTMLInputElement;
    expect(inviteInput.value).toContain("side=buy");
    expect(inviteInput.value).toContain("invite=1");
    expect(screen.getByRole("img", { name: /Scan to join Callbook Exchange Batch/i })).toBeInTheDocument();
  });

  it("generates spec-compliant offline QR matrices with valid finder patterns and ships Break-In 2.0 + Chain-56 fork artifacts", () => {
    const invitePayload = "https://callbook.sidecoo.com/?batch=31&side=sell&lots=75&invite=1";
    const matrix = generateQrMatrix(invitePayload);
    expect(matrix.version).toBeGreaterThanOrEqual(3);
    expect(matrix.size).toBe(17 + matrix.version * 4);
    // Top-left 7x7 finder border & 3x3 center must be dark (1)
    expect(matrix.modules[0]).toBe(1);
    expect(matrix.modules[3 * matrix.size + 3]).toBe(1);
    expect(matrix.modules[1 * matrix.size + 1]).toBe(0);

    const svg = buildQrSvgData(invitePayload);
    expect(svg.viewBoxSize).toBe(matrix.size + 8);
    expect(svg.pathD.length).toBeGreaterThan(200);

    const breakinDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/BREAKIN.md"), "utf8");
    expect(breakinDoc).toContain("888");
    expect(breakinDoc).toContain("78/78");
    expect(breakinDoc).toContain("not_allowed_on_host_acl");
    expect(fs.existsSync(path.join(REPO_ROOT, "scripts/break-in-all.mjs"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, "contracts/script/DeployBscMainnet.s.sol"))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, "contracts/test/MainnetFork.t.sol"))).toBe(true);
  });

  it("surfaces live BSC Mainnet (Chain 56) Zama FHEVM deployment, 4/4 Sourcify links, depositAndWrap proof, and honest HTTP 403 relayer framing", () => {
    expect(CHAIN_56_LIVE_DEPLOYMENT.chainId).toBe(56);
    expect(CHAIN_56_LIVE_DEPLOYMENT.protocolId).toBe(1);
    expect(CHAIN_56_LIVE_DEPLOYMENT.contracts).toHaveLength(4);
    expect(CHAIN_56_ADDRESSES.ConfidentialWBNB).toBe("0xCd2a1B3800Daa5aBBF71CfecEbe75Ed6d68cce4a");
    expect(CHAIN_56_ADDRESSES.TwoSidedMarketImpl).toBe("0x7bc338D90Fb28d43ae1D6Fe8a9618809dAD245a0");
    expect(CHAIN_56_ADDRESSES.ClearingLibrary).toBe("0x4A8535B6B889F232a15049FE550B79c085032494");
    expect(CHAIN_56_ADDRESSES.OrdersLibrary).toBe("0x2F5E5eC0241a5269a1DAA32423005858BE58d912");

    render(<ArchitectureProofBand />);

    expect(screen.getByText(/LIVE ON BSC MAINNET \(CHAIN 56\) · 4\/4 SOURCIFY VERIFIED/i)).toBeInTheDocument();
    expect(screen.getByText(/isAllowed\(deployer\) = true/i)).toBeInTheDocument();
    expect(screen.getByText(/relayer\.mainnet\.zama\.org currently returns HTTP 403/i)).toBeInTheDocument();
    expect(screen.getByText(/developer@zama\.org/i)).toBeInTheDocument();

    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href") || "");
    expect(links).toContain("https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17");
    for (const c of CHAIN_56_LIVE_DEPLOYMENT.contracts) {
      expect(links).toContain(c.bscscanUrl);
      expect(links).toContain(c.sourcifyUrl);
    }

    const chain56Json = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "docs/live-v7-bsc-mainnet-chain56.json"), "utf8"),
    );
    expect(chain56Json.chainId).toBe(56);
    expect(chain56Json.deployedContracts).toHaveLength(4);
    expect(chain56Json.liveDepositAndWrapProof.aclChecks.isAllowedDeployer).toBe(true);
    expect(chain56Json.liveDepositAndWrapProof.aclChecks.persistAllowedStranger).toBe(false);
  });

  it("enforces Hero 15-second clarity, strict Mainnet/Testnet copy honesty, exact 888 ACL wording, and Layer 2 collapsible deployment drawer", () => {
    render(<App />);

    expect(
      screen.getAllByText(/888 unauthorized ciphertext read attempts rejected by ACL/i).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText(
        /Deployed and verified on BSC Mainnet \(Chain 56, 4\/4 Sourcify \+ live euint64 wrap\); interactive sealed-order trading runs on BSC Testnet \(Chain 97\)/i,
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Wallet-Free Sealed Bidding — Try in 30s/i)).toBeInTheDocument();

    // Dense technical deployment specs live in Layer 2 collapsed <details> drawer by default
    const drawer = document.getElementById("bsc-mainnet-proof") as HTMLDetailsElement | null;
    expect(drawer).not.toBeNull();
    expect(drawer?.open).toBe(false);

    // Clicking Hero Layer 2 link opens the drawer
    fireEvent.click(screen.getByRole("button", { name: /Chain-56 Deployment & Specs \(Layer 2\)/i }));
    expect(drawer?.open).toBe(true);
  });

  it("degrades honestly when Zama Relayer v2 is unreachable during LiveBreakInProbe or when guest faucet is unavailable", async () => {
    vi.spyOn(walletLib, "runLiveRelayerBreakInProbe").mockResolvedValue({
      orderId: 5,
      attackerAddress: "0x919FbAFF4c16FA570de0029b0d9BAad313A0fb20",
      marketAddress: CHAIN_97_ADDRESSES.TwoSidedMarket as `0x${string}`,
      aclHostAddress: CHAIN_97_ADDRESSES.BNB_ACL_HOST as `0x${string}`,
      aclElapsedMs: 180,
      aclChecks: [
        {
          field: "fill",
          label: "Encrypted Fill (euint64)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.fill,
          persistAllowed: false,
        },
        {
          field: "limit",
          label: "Encrypted Limit (euint8)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.limit,
          persistAllowed: false,
        },
        {
          field: "q",
          label: "Encrypted Size q (euint64)",
          handle: LIVE_CHAIN_97_PROOFS.disclosure!.handles.q,
          persistAllowed: false,
        },
      ],
      relayer: {
        endpoint: "https://relayer.testnet.zama.org/v2/user-decrypt",
        httpStatus: 0,
        jobId: null,
        requestId: null,
        errorLabel: "network_error",
        rawMessage: "Relayer HTTP request failed (Failed to fetch); on-chain BNB_ACL_HOST.persistAllowed already returned false.",
        elapsedMs: 120,
      },
      attesterContrast: {
        attesterAddress: CHAIN_97_ADDRESSES.CallbookComplianceAttester as `0x${string}`,
        boundMarket: CHAIN_97_ADDRESSES.TwoSidedMarket as `0x${string}`,
        marketMatchesCanonical: true,
        verifierAddress: LIVE_CHAIN_97_PROOFS.complianceAttester.verifier,
        bestExecHandle: LIVE_CHAIN_97_PROOFS.complianceAttester.bestExecution.passedHandle,
        verifierAllowedOn1Bit: true,
        verifierAllowedOnRawFill: false,
        verifierAllowedOnRawLimit: false,
        attackerAllowedOn1Bit: false,
      },
      totalElapsedMs: 300,
    });

    render(<LiveBreakInProbe />);
    fireEvent.click(
      screen.getByRole("button", { name: /Try to Break Into Order #5 \(Live Zama ACL \+ Relayer Probe\)/i }),
    );
    expect(await screen.findByText(/ON-CHAIN ACL DENIED · RELAYER UNREACHABLE/i)).toBeInTheDocument();
    expect(screen.getByText(/On-Chain ACL Denied \(Relayer v2 Unreachable — Degraded Check\)/i)).toBeInTheDocument();

    // Guest faucet unreachable -> honestly falls back to local browser WASM FHE encryption (0 tx)
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("faucet offline"));
    const fakeSession: BrowserFheSession = {
      sdkVersion: "@zama-fhe/sdk@3.9.2",
      chainId: 97,
      relayerUrl: "https://relayer.testnet.zama.org",
      signerAddress: null,
      initMs: 250,
      usedCachedKey: true,
      encryptOrder: vi.fn(async ({ lots, limitLevel }) => ({
        encryptedQuantity: `0x${String(lots).padStart(64, "a")}` as `0x${string}`,
        encryptedLimit: `0x${String(limitLevel).padStart(64, "b")}` as `0x${string}`,
        inputProof: `0x${"cd".repeat(260)}` as `0x${string}`,
        encryptMs: 640,
      })),
      publicDecrypt: vi.fn(),
      userDecryptHandles: vi.fn(),
      clearPermits: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };

    render(
      <GuestTradeSandbox
        fheSession={fakeSession}
        liveFheSdkStatus="ready"
        fhePreloaded={true}
        onEnsureFheSession={async () => fakeSession}
        onJumpToCrackIt={() => {}}
        onJumpToProofs={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Place a Real Sealed Buy \(No Wallet · 30s\)/i }));
    expect(await screen.findByText(/Chain-97 guest gas faucet unreachable or rate-limited/i)).toBeInTheDocument();
    expect(screen.getByText("640 ms")).toBeInTheDocument();
  });
});
