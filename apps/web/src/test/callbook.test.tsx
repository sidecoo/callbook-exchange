import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeAbiParameters } from "viem";
import { App } from "../App";
import {
  ACL_HOST_ABI,
  CHAIN_97_ADDRESSES,
  CONFIDENTIAL_WBNB_ABI,
  PROTOCOL_CONSTANTS,
  TWO_SIDED_MARKET_ABI,
  WRAPPER_REGISTRY_ABI,
} from "../contracts/abi";
import {
  ACADEMIC_CITATIONS,
  ARCHITECTURE_BENCHMARK_MATRIX,
  BNB_FIVE_EXPOSURE_SURFACES,
  SIDECOO_AGENT_IDENTITY,
} from "../data/academicBenchmarks";
import { RECORDED_24_BATCHES, verifyConservation } from "../data/batches24";
import { getPeakHcuMetrics, HCU_LIMITS, PRODUCTION_HCU_MEASUREMENTS } from "../data/hcu";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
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
import { LiveProofExplorer } from "../components/LiveProofExplorer";
import { detectWasmIsolation } from "../lib/isolation";
import {
  buildLadder,
  buildTicksFromOnChainPrices,
  computeLadderId,
  formatRawUsdc,
} from "../lib/ladder";
import { LAB_PRESETS, runCallbookClearing, simulateThreeVenues, type LabOrder } from "../lib/orderWatchingLab";
import {
  buildDelegateDecryptionTx,
  buildFundingHelperTxs,
  buildGrantViewerAccessTx,
  buildRevokeDelegationTx,
  buildSubmitOrderTx,
  sendPreparedTransaction,
} from "../lib/wallet";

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

  it("ships Cloudflare Pages public/_headers with COOP same-origin + COEP credentialless + strict CSP including Zama S3 key host", () => {
    const headersFile = fs.readFileSync(path.join(WEB_ROOT, "public/_headers"), "utf8");
    expect(headersFile).toContain("Cross-Origin-Opener-Policy: same-origin");
    expect(headersFile).toContain("Cross-Origin-Embedder-Policy: credentialless");
    expect(headersFile).toContain("Content-Security-Policy:");
    expect(headersFile).toContain("wasm-unsafe-eval");
    expect(headersFile).toContain("https://relayer.testnet.zama.org");
    expect(headersFile).toContain("https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com");
    expect(headersFile).toContain("X-Content-Type-Options: nosniff");
    expect(headersFile).toContain("X-Frame-Options: DENY");
  });
});

describe("Live Chain-97 Proofs Bundle & Batch Tuple Decoding", () => {
  it("bundles live BSC Testnet Scenarios A, B, C, E, F (18-order stress), Selective Disclosure D, and Revocable IACL G", () => {
    expect(LIVE_CHAIN_97_PROOFS.chainId).toBe(97);
    expect(LIVE_CHAIN_97_PROOFS.batches).toHaveLength(5);
    expect(LIVE_CHAIN_97_PROOFS.totalDisclosedDemoOrders).toBe(40);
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
    expect(e.handles).toHaveLength(6);
    expect(f.id).toBe("F");
    expect(f.batchId).toBe(11);
    expect(f.orders).toHaveLength(18);
    expect(f.result.ok).toBe(true);
    expect(f.result.k).toBe(17);
    expect(f.result.volume).toBe(220);
    expect(f.handles).toHaveLength(6);
    expect(f.keeperActions.filter((x) => x.kind === "clearStep")).toHaveLength(6);
    expect(f.keeperActions.filter((x) => x.kind === "claim")).toHaveLength(7);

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

describe("ABI Parity Against Deployed Solidity Contracts", () => {
  it("matches every function name and constant in TwoSidedMarket.sol, CallbookBook.sol, and ConfidentialWBNB.sol", () => {
    const twoSidedSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/TwoSidedMarket.sol"), "utf8");
    const callbookSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/CallbookBook.sol"), "utf8");
    const cwBnbSrc = fs.readFileSync(path.join(REPO_ROOT, "contracts/src/ConfidentialWBNB.sol"), "utf8");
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

describe("Repo Artifacts, Copy Hygiene & End-to-End UI Rendering", () => {
  it("loads visibility.json and evidence.json and distinguishes FHE-protected vs network metadata (RT-12)", () => {
    expect(REPO_VISIBILITY.facts.length).toBeGreaterThanOrEqual(8);
    expect(REPO_EVIDENCE.length).toBeGreaterThanOrEqual(10);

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

  it("contains zero AI-slop clichés, zero Co-Authored-By tags, and zero third-party trackers in web source", () => {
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
      /google-analytics|googletagmanager|mixpanel|segment\.com|fonts\.googleapis/i,
      /\b(blindcross|oblivionpool|quietstrike|basaltcredit)\b/i,
    ];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      for (const rx of forbidden) {
        expect(content, `Forbidden pattern ${rx} found in ${file}`).not.toMatch(rx);
      }
    }
  });

  it("matches THREAT-MODEL.md §1 cell-for-cell against visibility.json across all 10 facts x 9 actors", () => {
    const tm = fs.readFileSync(path.join(REPO_ROOT, "THREAT-MODEL.md"), "utf8");
    const section1Match = tm.match(/## 1\. What We Protect[\s\S]*?(?=\n## 2\.)/);
    expect(section1Match).not.toBeNull();

    const tableLines = section1Match![0]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("|") && l.endsWith("|"));

    // Header + separator + 10 fact rows
    expect(tableLines.length).toBe(2 + REPO_VISIBILITY.facts.length);

    const parseRow = (line: string) =>
      line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());

    const headerCells = parseRow(tableLines[0]);
    // [Fact, ...9 actors, How It Is Enforced]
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

  it("renders Live Chain-97 Proofs by default, links GitHub repo, never fakes FHE SDK Ready, and fail-closes Live Testnet submission (RT-04)", () => {
    render(<App />);

    expect(screen.getByText("Callbook Exchange")).toBeInTheDocument();
    expect(screen.queryByText(/FHE SDK Ready/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Live BSC Testnet \(Chain 97\) On-Chain Proofs/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Zero-Backend Agent Disclosure/i)).toBeInTheDocument();
    expect(screen.getByText(/Scenario E · Batch #9/i)).toBeInTheDocument();
    expect(screen.getByText(/Scenario F · Batch #11/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Live On-Chain Forensic Diff/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Academic Foundations & Confidential Execution Benchmark/i })).toBeInTheDocument();

    // GitHub repo links present in TopBar & Footer
    const repoLinks = screen
      .getAllByRole("link")
      .filter((a) => a.getAttribute("href") === "https://github.com/sidecoo/callbook-exchange");
    expect(repoLinks.length).toBeGreaterThanOrEqual(2);

    // Switch to Trading Desk (defaults to live BSC Testnet mode -> addresses pre-populated & submit fail-closed disabled until @zama-fhe/sdk initialized)
    fireEvent.click(screen.getByRole("tab", { name: /Trading Desk/i }));
    expect(screen.getByText("32-Level Price Ladder")).toBeInTheDocument();
    expect(screen.getByDisplayValue(CHAIN_97_ADDRESSES.TwoSidedMarket)).toBeInTheDocument();
    expect(screen.getByDisplayValue(CHAIN_97_ADDRESSES.ConfidentialWBNB)).toBeInTheDocument();
    expect(screen.getByText("Live FHE SDK: Not Initialized")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Initialize @zama-fhe\/sdk \(Chain 97\)/i })).toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: /Live Submit Disabled/i });
    expect(submitBtn).toBeDisabled();

    // Switch to Recorded 24-Batch Replay mode -> manual replay stepping works cleanly
    fireEvent.click(screen.getByRole("button", { name: /Recorded 24-Batch Replay/i }));
    expect(screen.getByText("RECORDED 24-BATCH REPLAY")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2\. clearStep\(\)/i }));
    expect(screen.getByText(/Manual clearStep\(1\)/i)).toBeInTheDocument();

    // Switch to 24-Batch & HCU Proof -> explicit raw cUSDC ($35.83) unit label (RT-09)
    fireEvent.click(screen.getByRole("tab", { name: /24-Batch & HCU Proof/i }));
    expect(screen.getByText("53,895 lots")).toBeInTheDocument();
    expect(screen.getByText("35,830,347 raw cUSDC ($35.83)")).toBeInTheDocument();

    // Switch to Order-Watching Lab
    fireEvent.click(screen.getByRole("tab", { name: /Order-Watching Lab/i }));
    expect(
      screen.getByRole("heading", { name: /Order-Watching Lab — Why Batching Needs FHE/i })
    ).toBeInTheDocument();
    expect(screen.getByText("9.3%")).toBeInTheDocument();
    expect(screen.getByText("+60.1 BNB")).toBeInTheDocument();
    expect(screen.getByText("8 txs")).toBeInTheDocument();
    expect(screen.getByText("$394")).toBeInTheDocument();

    // Switch to Visibility & Readiness -> "tracked data surfaces" (never "audited data surfaces"), IP shows NOT VISIBLE
    fireEvent.click(screen.getByRole("tab", { name: /Visibility & Readiness/i }));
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

  it("ships Goldsky Turbo Pipeline v1.0.0 config, ZAMA_INTEGRATION.md, fhevm-lint.mjs, and GitHub Actions CI", () => {
    const pipeline = fs.readFileSync(path.join(REPO_ROOT, "goldsky/pipeline.yaml"), "utf8");
    expect(pipeline).toContain("dataset_name: zama.decrypted_transfers");
    expect(pipeline).toContain("chain_id: 97");
    expect(pipeline).toContain("0xbD875FBC6048461f703691793049Da082CeF9e78");
    expect(pipeline).toContain("0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4");

    const zamaDoc = fs.readFileSync(path.join(REPO_ROOT, "docs/ZAMA_INTEGRATION.md"), "utf8");
    expect(zamaDoc).toContain("ConfidentialTokenWrappersRegistry");
    expect(zamaDoc).toContain("delegateForUserDecryption");
    expect(zamaDoc).toContain("zama.decrypted_transfers");

    const ci = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("forge test");
    expect(ci).toContain("fhevm-lint.mjs");
    expect(ci).toContain("npm test");

    const skill = fs.readFileSync(path.join(WEB_ROOT, "public/skill.md"), "utf8");
    expect(skill).toContain("sidecoo.ai");
    expect(skill).toContain("Pioneer **#3**");
  });
});

describe("v4 Coprocessor-Lag Resilient Decrypt, Product Hero & Zero-Wallet Sample Encryption", () => {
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

  it("renders Product-First Hero, Confidentiality Boundary table, and encrypts live sample orders without a wallet", async () => {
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
      <LiveProofExplorer
        fheSession={fakeSession}
        liveFheSdkStatus="ready"
        fhePreloaded={true}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Execute large BNB Chain orders without exposing your size or limit price/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Visible On-Chain \(Public\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Encrypted \(FHE Ciphertext\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Authorized Viewer \(disclose \/ IACL\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Encrypt Sample Order Live$/i }));

    expect(await screen.findByText("842 ms")).toBeInTheDocument();
    expect(screen.getByText("324 B")).toBeInTheDocument();
    expect(screen.getByText("484 B")).toBeInTheDocument();

    // Change sample size & encrypt again -> confirms 0 B delta invariant live
    fireEvent.click(screen.getByRole("button", { name: "500 lots" }));
    fireEvent.click(screen.getByRole("button", { name: /^Encrypt Sample Order Live$/i }));

    expect(await screen.findByText("484 B (0 B delta)")).toBeInTheDocument();
    expect(fakeSession.encryptOrder).toHaveBeenCalledTimes(2);
  });

  it("ships root package.json with verify:live script pointing to scripts/verify-live.mjs", () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    expect(rootPkg.scripts["verify:live"]).toBe("node scripts/verify-live.mjs");
    expect(fs.existsSync(path.join(REPO_ROOT, "scripts/verify-live.mjs"))).toBe(true);
  });
});

describe("v5 Honest Order Attribution & Trading Desk SELL Tick Auto-Align", () => {
  it("renders 'Separate Test Wallet (Ours)' instead of 'External Testnet Orders' and removes 'institutional' marketing overclaims", () => {
    render(<LiveProofExplorer fheSession={null} liveFheSdkStatus="unloaded" />);
    expect(screen.getByText("Separate Test Wallet (Ours)")).toBeInTheDocument();
    expect(screen.queryByText(/External Testnet Orders/i)).not.toBeInTheDocument();
    expect(screen.getByText(/SEALED UNIFORM-PRICE BATCH EXCHANGE/i)).toBeInTheDocument();
    expect(screen.queryByText(/institutional/i)).not.toBeInTheDocument();

    const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).not.toMatch(/External Testnet Orders/i);
    expect(readme).not.toMatch(/\binstitutional\b/i);
    expect(readme).toContain("Separate test wallet (ours)");
  });

  it("auto-aligns Trading Desk limit tick to L15 on SELL and L20 on BUY unless the user manually selects a custom tick", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("tab", { name: /Trading Desk/i }));

    const limitSelect = screen.getByLabelText(/Limit Price Level/i) as HTMLSelectElement;
    const buyBtn = screen.getByRole("button", { name: /Buy cWBNB \(submitBuy\)/i });
    const sellBtn = screen.getByRole("button", { name: /Sell cWBNB \(submitSell\)/i });

    // Default: BUY @ L20
    expect(limitSelect.value).toBe("20");

    // Toggle to SELL -> auto-aligns to L15 (crosses live Demo MM bids immediately)
    fireEvent.click(sellBtn);
    expect(limitSelect.value).toBe("15");

    // Toggle back to BUY -> auto-aligns to L20
    fireEvent.click(buyBtn);
    expect(limitSelect.value).toBe("20");

    // Manually edit custom tick -> preserved across side toggles
    fireEvent.change(limitSelect, { target: { value: "18" } });
    expect(limitSelect.value).toBe("18");

    fireEvent.click(sellBtn);
    expect(limitSelect.value).toBe("18");

    fireEvent.click(buyBtn);
    expect(limitSelect.value).toBe("18");
  });
});
