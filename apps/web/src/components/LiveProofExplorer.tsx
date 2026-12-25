import { useMemo, useState } from "react";
import { isAddress, type Address, type Hex } from "viem";
import { CHAIN_97_ADDRESSES, PROTOCOL_CONSTANTS } from "../contracts/abi";
import {
  ACADEMIC_CITATIONS,
  ARCHITECTURE_BENCHMARK_MATRIX,
  BNB_FIVE_EXPOSURE_SURFACES,
  SIDECOO_AGENT_IDENTITY,
} from "../data/academicBenchmarks";
import { LIVE_CHAIN_97_PROOFS, type LiveScenarioBatchProof } from "../data/liveProofs";
import {
  verifyBatchPublicDecrypt,
  type BrowserFheSession,
  type DecodedBatchTuple,
  type LiveFheSdkStatus,
} from "../lib/fheSdk";
import { buildLadderTicks, formatLots, formatRawUsdc, formatUsdPrice, shortenHash } from "../lib/ladder";
import {
  buildSubmitOrderTx,
  countChainOrdersByAttribution,
  readAclPersistAllowed,
  readForensicTxDiff,
  readLiveBatchFull,
  type ForensicTxDiffResult,
} from "../lib/wallet";

const SAMPLE_DISPOSABLE_TRADER: Address = "0x000000000000000000000000000000000000cA11";
const SAMPLE_LADDER_ID: Hex = "0x07eb789fbe727abfe4d452286478a2d94db950e020761ca939d84f55336fdb32";

interface SampleEncryptResult {
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
  limitPriceUsd: number;
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
  inputProofBytes: number;
  ciphertextPayloadBytes: number;
  calldataBytes: number;
  encryptMs: number;
  previousCalldataBytes: number | null;
}

interface BatchVerificationResult {
  batchId: number;
  decryptMs: number;
  attempts: number;
  onChain: DecodedBatchTuple;
  kms: DecodedBatchTuple;
  allMatch: boolean;
  proofBytes: number;
}

interface LiveProofExplorerProps {
  fheSession?: BrowserFheSession | null;
  liveFheSdkStatus?: LiveFheSdkStatus;
  liveFheSdkError?: string | null;
  fhePreloaded?: boolean;
  onEnsureFheSession?: () => Promise<BrowserFheSession>;
  onOpenTradingDesk?: () => void;
}

const CONFIDENTIALITY_BOUNDARY_ROWS = [
  {
    field: "Order size (q) & limit level (L)",
    publicView: "Opaque bytes32 handles only · constant 484-byte calldata",
    encryptedState: "euint64 q & euint8 L sealed client-side in browser WASM",
    authorizedViewer: "Owner + up to 3 disclose() viewers (0-gas EIP-712 userDecrypt)",
  },
  {
    field: "32-level orderbook depth (DL_k, SL_k)",
    publicView: "Never revealed on-chain or via RPC",
    encryptedState: "Contract-only FHE ciphertexts permanently",
    authorizedViewer: "Never decryptable by anyone — not owners, auditors, or keepers",
  },
  {
    field: "Escrow, fills, payments & refunds",
    publicView: "Fixed 2 ERC-7984 encrypted transfers per settled order (1 per refund)",
    encryptedState: "euint64 escrow, fill, payment & refund handles",
    authorizedViewer: "Owner, per-order disclose() viewers, or revocable IACL auditor",
  },
  {
    field: "Batch clearing result",
    publicView: "6-field uniform tuple (ok, k*, T, buyersRationed, A_p, A_lvl)",
    encryptedState: "Masked to 0 if batch fails (<3 funded orders/side or T = 0)",
    authorizedViewer: "Publicly verified on-chain via Zama KMS FHE.checkSignatures()",
  },
  {
    field: "L1 settlement metadata",
    publicView: "Wallet address, buy/sell side, timestamp, 0.0001 BNB keeper fee",
    encryptedState: "Public by design (standard EVM L1 execution envelope)",
    authorizedViewer: "Visible on BscScan for permissionless liveness & accounting",
  },
] as const;

export function LiveProofExplorer({
  fheSession = null,
  liveFheSdkStatus = "unloaded",
  liveFheSdkError = null,
  fhePreloaded = false,
  onEnsureFheSession,
  onOpenTradingDesk,
}: LiveProofExplorerProps = {}) {
  const proof = LIVE_CHAIN_97_PROOFS;
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const sampleTicks = useMemo(() => buildLadderTicks(600, PROTOCOL_CONSTANTS.K), []);

  // Zero-wallet Live Sample Order Encryption state (uses preloaded browser FHE worker)
  const [sampleSide, setSampleSide] = useState<"buy" | "sell">("buy");
  const [sampleLotsInput, setSampleLotsInput] = useState<string>("100");
  const [sampleLevel, setSampleLevel] = useState<number>(19);
  const [sampleBusy, setSampleBusy] = useState<boolean>(false);
  const [sampleStatus, setSampleStatus] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [sampleResult, setSampleResult] = useState<SampleEncryptResult | null>(null);

  const [verifyingBatch, setVerifyingBatch] = useState<number | null>(null);
  const [kmsProgress, setKmsProgress] = useState<string | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<Record<number, BatchVerificationResult>>({});
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [liveTotals, setLiveTotals] = useState<{
    currentBatch: number;
    nOrders: number;
    demoOrders: number;
    externalOrders: number;
  } | null>(null);
  const [refreshingTotals, setRefreshingTotals] = useState<boolean>(false);
  const [aclChecking, setAclChecking] = useState<boolean>(false);
  const [customJudgeAddr, setCustomJudgeAddr] = useState<string>("");
  const [aclLiveResult, setAclLiveResult] = useState<{
    owner: boolean;
    auditor: boolean;
    stranger: boolean;
    custom?: { address: string; allowed: boolean };
  } | null>(null);
  const [aclError, setAclError] = useState<string | null>(null);

  // Live On-Chain Forensic Diff state (proves constant calldata length & zero price/size side-channel)
  const [forensicPairIdx, setForensicPairIdx] = useState<number>(0);
  const [forensicBusy, setForensicBusy] = useState<boolean>(false);
  const [forensicDiff, setForensicDiff] = useState<ForensicTxDiffResult | null>(null);
  const [forensicError, setForensicError] = useState<string | null>(null);

  const forensicPairs: ReadonlyArray<{
    label: string;
    descA: string;
    txA: Hex;
    descB: string;
    txB: Hex;
  }> = [
    {
      label: "18-Order Stress Batch #11 Buy Diff (25 lots @ L19 $609 vs 45 lots @ L17 $603)",
      descA: "Order #23: BUY 25 lots @ L19 ($609)",
      txA: "0x44809e91be13d6e719f419c6c5202d0d1bd72b6b990c4e149d74564018a0af7b",
      descB: "Order #40: BUY 45 lots @ L17 ($603)",
      txB: "0x2970bc05f35579a4130452fad775c22c7a41622cbab19441ef61250ff47bc064",
    },
    {
      label: "Same-Side Buy Diff (100 lots @ L20 $612 vs 150 lots @ L17 $603 · Batch #3)",
      descA: "Order #5: BUY 100 lots @ L20 ($612)",
      txA: "0x181438ecc95e71665b9b9d0983c307de1e52c43fc72f50ca34486ae2d3430714",
      descB: "Order #4: BUY 150 lots @ L17 ($603)",
      txB: "0x3d0f54d41d46a62c61beb8b8f7bd68cc7ce9d12ff7d15646587e786dbb2ba778",
    },
    {
      label: "Same-Side Sell Diff (100 lots @ L14 $594 vs 150 lots @ L16 $600 · Batch #3)",
      descA: "Order #3: SELL 100 lots @ L14 ($594)",
      txA: "0xecbb53ce1004e7bd52e22378ce1833335f809deb28ea109ea61334c57adbd94c",
      descB: "Order #7: SELL 150 lots @ L16 ($600)",
      txB: "0xa93cb4fd22101bbd80fe6652529655a9e0f326a692b1e6f46c617e740564ae78",
    },
    {
      label: "Cross-Side Diff (BUY 100 @ L20 $612 vs SELL 120 @ L15 $597 · Batch #3)",
      descA: "Order #5: BUY 100 lots @ L20 ($612)",
      txA: "0x181438ecc95e71665b9b9d0983c307de1e52c43fc72f50ca34486ae2d3430714",
      descB: "Order #6: SELL 120 lots @ L15 ($597)",
      txB: "0x8d62aa7938a9d06e853b5d4b448e3d16e8686ea331b8775362f1ed082ad67c78",
    },
  ];
  const activeForensicPair = forensicPairs[forensicPairIdx] ?? forensicPairs[0];

  const handleRunForensicDiff = async () => {
    setForensicError(null);
    setForensicBusy(true);
    try {
      const diff = await readForensicTxDiff(activeForensicPair.txA, activeForensicPair.txB);
      setForensicDiff(diff);
    } catch (err) {
      setForensicError(err instanceof Error ? err.message : "Failed to fetch live transactions from Chain 97.");
    } finally {
      setForensicBusy(false);
    }
  };

  const disclosedDemoAddresses = [
    ...proof.demoParticipantsDisclosure.buyers.map((b) => b.address),
    ...proof.demoParticipantsDisclosure.sellers.map((s) => s.address),
  ];
  const demoOrderCount = liveTotals ? liveTotals.demoOrders : proof.totalDisclosedDemoOrders;
  const externalOrderCount = liveTotals ? liveTotals.externalOrders : null;

  const handleRefreshChainCounters = async () => {
    setVerifyError(null);
    setRefreshingTotals(true);
    try {
      const counts = await countChainOrdersByAttribution(proof.marketAddress, disclosedDemoAddresses);
      setLiveTotals({
        currentBatch: counts.currentBatch,
        nOrders: counts.totalOrders,
        demoOrders: counts.demoOrders,
        externalOrders: counts.externalOrders,
      });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Failed to query Chain 97 RPC.");
    } finally {
      setRefreshingTotals(false);
    }
  };

  const parsedSampleLots = Math.max(1, Math.min(Number.parseInt(sampleLotsInput || "0", 10) || 100, 100_000));
  const selectedSampleTick = sampleTicks[sampleLevel] ?? sampleTicks[19] ?? sampleTicks[0];

  const handleEncryptSampleOrder = async () => {
    setSampleError(null);
    setSampleBusy(true);
    try {
      let activeSession = fheSession;
      if (!activeSession) {
        if (!onEnsureFheSession) {
          throw new Error("Browser FHE worker session is unavailable in this environment.");
        }
        setSampleStatus("Initializing @zama-fhe/sdk browser worker & verifying Chain-97 FHE key...");
        activeSession = await onEnsureFheSession();
      }
      setSampleStatus("Encrypting (euint64 q, euint8 L) in browser Web Worker (zero wallet, zero tx)...");
      const encrypted = await activeSession.encryptOrder({
        marketAddress: proof.marketAddress,
        traderAddress: SAMPLE_DISPOSABLE_TRADER,
        lots: parsedSampleLots,
        limitLevel: sampleLevel,
      });
      const encodedTx = buildSubmitOrderTx({
        marketAddress: proof.marketAddress,
        side: sampleSide,
        ladderId: SAMPLE_LADDER_ID,
        maxBatchId: 12n,
        encryptedQuantity: encrypted.encryptedQuantity,
        encryptedLimit: encrypted.encryptedLimit,
        inputProof: encrypted.inputProof,
      });
      const inputProofBytes = Math.max(0, (encrypted.inputProof.length - 2) / 2);
      const calldataBytes = Math.max(0, (encodedTx.data.length - 2) / 2);
      // 32B encQ handle + 32B encL handle + Zama inputProof bytes
      const ciphertextPayloadBytes = 64 + inputProofBytes;

      setSampleResult((prev) => ({
        side: sampleSide,
        lots: parsedSampleLots,
        limitLevel: sampleLevel,
        limitPriceUsd: selectedSampleTick.price,
        encryptedQuantity: encrypted.encryptedQuantity,
        encryptedLimit: encrypted.encryptedLimit,
        inputProof: encrypted.inputProof,
        inputProofBytes,
        ciphertextPayloadBytes,
        calldataBytes,
        encryptMs: encrypted.encryptMs,
        previousCalldataBytes: prev ? prev.calldataBytes : null,
      }));
      setSampleStatus(
        `Encrypted live in ${encrypted.encryptMs} ms (${calldataBytes}-byte ${sampleSide === "buy" ? "submitBuy" : "submitSell"} calldata · zero transaction broadcast).`,
      );
    } catch (err) {
      setSampleStatus(null);
      setSampleError(
        err instanceof Error ? err.message : "Live browser FHE encryption failed.",
      );
    } finally {
      setSampleBusy(false);
    }
  };

  const handleReverifyBatchKms = async (batch: LiveScenarioBatchProof) => {
    setVerifyError(null);
    setKmsProgress(null);
    setVerifyingBatch(batch.batchId);
    try {
      const liveFull = await readLiveBatchFull(proof.marketAddress, BigInt(batch.batchId));
      const handlesToDecrypt = liveFull.handles.length === 6 ? liveFull.handles : batch.handles;
      const kmsRes = await verifyBatchPublicDecrypt(handlesToDecrypt, {
        onProgress: (p) => setKmsProgress(`Batch #${batch.batchId}: ${p.message}`),
      });
      const onChain = liveFull.result;
      const kms = kmsRes.decoded;
      const allMatch =
        onChain.ok === kms.ok &&
        onChain.k === kms.k &&
        onChain.volume === kms.volume &&
        onChain.buyersRationed === kms.buyersRationed &&
        onChain.priority === kms.priority &&
        onChain.level === kms.level;

      setVerifiedMap((prev) => ({
        ...prev,
        [batch.batchId]: {
          batchId: batch.batchId,
          decryptMs: kmsRes.decryptMs,
          attempts: kmsRes.attempts,
          onChain,
          kms,
          allMatch,
          proofBytes: (kmsRes.proof.length - 2) / 2,
        },
      }));
      setKmsProgress(null);
    } catch (err) {
      setKmsProgress(null);
      setVerifyError(
        err instanceof Error ? `Batch #${batch.batchId} KMS verification failed: ${err.message}` : "KMS verification failed."
      );
    } finally {
      setVerifyingBatch(null);
    }
  };

  const handleCheckLiveAcl = async () => {
    if (!proof.disclosure) return;
    setAclError(null);
    setAclChecking(true);
    try {
      const fillHandle = proof.disclosure.handles.fill;
      const [ownerOk, auditorOk, strangerOk] = await Promise.all([
        readAclPersistAllowed(fillHandle, proof.disclosure.owner),
        readAclPersistAllowed(fillHandle, proof.disclosure.auditor),
        readAclPersistAllowed(fillHandle, proof.disclosure.stranger),
      ]);
      let custom: { address: string; allowed: boolean } | undefined;
      if (customJudgeAddr.trim()) {
        if (!isAddress(customJudgeAddr.trim())) {
          throw new Error("Enter a valid 0x address to check against BNB_ACL_HOST.");
        }
        const allowed = await readAclPersistAllowed(fillHandle, customJudgeAddr.trim() as Address);
        custom = { address: customJudgeAddr.trim(), allowed };
      }
      setAclLiveResult({ owner: ownerOk, auditor: auditorOk, stranger: strangerOk, custom });
    } catch (err) {
      setAclError(err instanceof Error ? err.message : "Live ACL read failed.");
    } finally {
      setAclChecking(false);
    }
  };

  return (
    <div className="proof-layout">
      {/* Product-First Sealed Batch Exchange Hero + Zero-Wallet Live Sample Order Encryption */}
      <section className="panel product-hero" aria-label="Callbook Exchange product overview and live FHE encryption">
        <div className="hero-grid">
          <div className="hero-copy-col">
            <div className="hero-eyebrow mono">
              SEALED UNIFORM-PRICE BATCH EXCHANGE · BNB SMART CHAIN · ZAMA FHEVM
            </div>
            <h1 className="hero-title">
              Execute large BNB Chain orders without exposing your size or limit price.
            </h1>
            <p className="hero-lead">
              Built for DeFi traders, market makers, and treasuries on BNB Smart Chain. Every order quantity (
              <code>euint64</code>), limit price (<code>euint8</code>), and all 32 price-ladder depth buckets stay
              encrypted on-chain during continuous 60-second batches — only a single uniform clearing tuple decrypts
              publicly via Zama KMS, while traders retain selective <code>disclose()</code> and revocable{" "}
              <code>IACL</code> audit controls.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={sampleBusy}
                onClick={() => void handleEncryptSampleOrder()}
              >
                {sampleBusy ? "Encrypting in Browser WASM..." : "Encrypt Sample Order Live"}
              </button>
              {onOpenTradingDesk && (
                <button type="button" className="btn btn-secondary" onClick={onOpenTradingDesk}>
                  Open Live Trading Desk &rarr;
                </button>
              )}
            </div>
            <div className="hero-trust-row mono">
              <span>Admin-free &amp; oracle-free</span>
              <span>·</span>
              <span>60s uniform clearing</span>
              <span>·</span>
              <span>0-dust ERC-7984 settlement</span>
              <span>·</span>
              <span>
                {liveFheSdkStatus === "ready"
                  ? fhePreloaded
                    ? `Browser FHE worker preloaded (${fheSession?.initMs ?? 0} ms)`
                    : `Browser FHE worker active (${fheSession?.initMs ?? 0} ms)`
                  : liveFheSdkStatus === "loading"
                    ? "Warming browser FHE worker..."
                    : "Browser FHE worker loads on demand"}
              </span>
            </div>
          </div>

          {/* Zero-Wallet Interactive Sample Order Encryption Card */}
          <div className="sample-encrypt-card" aria-label="Zero-wallet live FHE order encryption sandbox">
            <div className="sample-card-head">
              <div>
                <div className="sample-card-title">Live Browser FHE Encryption (No Wallet)</div>
                <div className="muted-inline">
                  Runs real <code>@zama-fhe/sdk</code> TFHE encryption in your browser against Chain-97{" "}
                  <code>TwoSidedMarket</code> — zero MetaMask, zero gas, zero tx sent.
                </div>
              </div>
              <span className="badge badge-bid">REAL TFHE</span>
            </div>

            <div className="sample-controls">
              <div className="side-toggle compact-toggle" role="group" aria-label="Sample order side">
                <button
                  type="button"
                  className={sampleSide === "buy" ? "side-btn buy active" : "side-btn buy"}
                  aria-pressed={sampleSide === "buy"}
                  onClick={() => setSampleSide("buy")}
                >
                  BUY cWBNB
                </button>
                <button
                  type="button"
                  className={sampleSide === "sell" ? "side-btn sell active" : "side-btn sell"}
                  aria-pressed={sampleSide === "sell"}
                  onClick={() => setSampleSide("sell")}
                >
                  SELL cWBNB
                </button>
              </div>

              <div className="sample-inputs-row">
                <label className="field-inline">
                  <span>Sample Quantity (lots)</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    className="input mono"
                    aria-label="Sample order quantity in lots"
                    value={sampleLotsInput}
                    onChange={(e) => setSampleLotsInput(e.target.value)}
                  />
                </label>
                <label className="field-inline">
                  <span>Encrypted Limit Price (euint8)</span>
                  <select
                    className="input mono"
                    aria-label="Sample order limit price level"
                    value={sampleLevel}
                    onChange={(e) => setSampleLevel(Number(e.target.value))}
                  >
                    {sampleTicks.map((t) => (
                      <option key={t.level} value={t.level}>
                        L{String(t.level).padStart(2, "0")} · {formatUsdPrice(t.price)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="quick-chips">
                {[25, 100, 250, 500].map((qty) => (
                  <button
                    key={qty}
                    type="button"
                    className={parsedSampleLots === qty ? "chip-btn active mono" : "chip-btn mono"}
                    onClick={() => setSampleLotsInput(String(qty))}
                  >
                    {qty} lots
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={sampleBusy}
                onClick={() => void handleEncryptSampleOrder()}
              >
                {sampleBusy
                  ? "Running Browser FHE Worker..."
                  : `Encrypt Sample ${sampleSide.toUpperCase()} (${formatLots(parsedSampleLots)} lots @ ${formatUsdPrice(selectedSampleTick.price)})`}
              </button>
            </div>

            {sampleStatus && (
              <p className="inline-feedback mono" role="status">
                {sampleStatus}
              </p>
            )}

            {(sampleError || (liveFheSdkStatus === "error" && liveFheSdkError && !sampleResult)) && (
              <p className="isolation-notice mono" role="status">
                {sampleError ?? liveFheSdkError}
              </p>
            )}

            {sampleResult && (
              <div className="sample-encrypt-result mono" aria-label="Encrypted sample order output">
                <div className="sample-metrics-row">
                  <div>
                    <span className="muted-label">Encrypt Time</span>
                    <strong>{sampleResult.encryptMs} ms</strong>
                  </div>
                  <div>
                    <span className="muted-label">Ciphertext + Proof</span>
                    <strong>{sampleResult.ciphertextPayloadBytes} B</strong>
                  </div>
                  <div>
                    <span className="muted-label">Encoded Calldata</span>
                    <strong>
                      {sampleResult.calldataBytes} B
                      {sampleResult.previousCalldataBytes !== null &&
                      sampleResult.previousCalldataBytes === sampleResult.calldataBytes
                        ? " (0 B delta)"
                        : ""}
                    </strong>
                  </div>
                </div>
                <div className="sample-handle-grid">
                  <div>
                    <span className="muted-label">Quantity Handle (euint64 q = {formatLots(sampleResult.lots)})</span>
                    <code>{shortenHash(sampleResult.encryptedQuantity, 14, 10)}</code>
                  </div>
                  <div>
                    <span className="muted-label">
                      Limit Handle (euint8 L{sampleResult.limitLevel} = {formatUsdPrice(sampleResult.limitPriceUsd)})
                    </span>
                    <code>{shortenHash(sampleResult.encryptedLimit, 14, 10)}</code>
                  </div>
                  <div>
                    <span className="muted-label">Zama ZK Input Proof ({sampleResult.inputProofBytes} bytes)</span>
                    <code>{shortenHash(sampleResult.inputProof, 14, 10)}</code>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Clean Visible On-Chain vs Encrypted vs Authorized IACL Viewer Table */}
        <div style={{ marginTop: "1rem" }}>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="confidentiality-boundary-caption"
            className="table-wrapper"
          >
            <table className="data-table boundary-table">
              <caption id="confidentiality-boundary-caption" className="sr-only">
                Visible on-chain versus encrypted ciphertext versus authorized IACL viewer access boundaries
              </caption>
              <thead>
                <tr>
                  <th>Order / Market Field</th>
                  <th>Visible On-Chain (Public)</th>
                  <th>Encrypted (FHE Ciphertext)</th>
                  <th>Authorized Viewer (disclose / IACL)</th>
                </tr>
              </thead>
              <tbody>
                {CONFIDENTIALITY_BOUNDARY_ROWS.map((row) => (
                  <tr key={row.field}>
                    <th scope="row">{row.field}</th>
                    <td>{row.publicView}</td>
                    <td>{row.encryptedState}</td>
                    <td>{row.authorizedViewer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Live Chain-97 Verification Overview & Honest Two-Column Accounting */}
      <section className="panel" aria-label="Live BSC Testnet verification overview">
        <div className="panel-head">
          <h2>Live BSC Testnet (Chain 97) On-Chain Proofs — Zero Wallet Required</h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={refreshingTotals}
            onClick={() => void handleRefreshChainCounters()}
          >
            {refreshingTotals ? "Scanning On-Chain Owners..." : "Refresh Live Chain 97 Counters"}
          </button>
        </div>
        <p className="panel-subcopy">
          Every batch below settled live on{" "}
          <a href={`${explorer}/address/${proof.marketAddress}`} target="_blank" rel="noopener noreferrer" className="footer-link mono">
            TwoSidedMarket ({shortenHash(proof.marketAddress, 8, 6)})
          </a>{" "}
          using Zama Relayer v2 KMS threshold proofs (<code>FHE.checkSignatures</code>) and official{" "}
          <code>cUSDCMock</code>. You can re-run live KMS public decryption and <code>BNB_ACL_HOST</code> queries directly in this browser without connecting a wallet or downloading encryption keys.
        </p>

        <div className="kpi-grid mono" style={{ marginTop: "0.75rem" }}>
          <div className="kpi-card">
            <div className="muted-label">Demo Verification Orders (Disclosed)</div>
            <div className="metric-lg">{demoOrderCount}</div>
            <div className="muted-inline">6 side-separated wallets (3 buyers, 3 sellers)</div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Separate Test Wallet (Ours)</div>
            <div className="metric-lg">{externalOrderCount !== null ? externalOrderCount : "Click Refresh"}</div>
            <div className="muted-inline">
              {liveTotals
                ? `Outside 6 demo-MM wallets · total nOrders=${liveTotals.nOrders} (Batch #${liveTotals.currentBatch})`
                : "Orders outside the 6 demo-MM wallets"}
            </div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Verified Live Scenarios</div>
            <div className="metric-lg">{proof.batches.length} Batches + ACL</div>
            <div className="muted-inline">Matched · Rationed · 0-HCU Cancel · Disclose</div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Transfer Shape Invariant</div>
            <div className="metric-lg">2 / order (settled)</div>
            <div className="muted-inline">Fixed 2 ERC-7984 transfers per settled order; 1 per refund</div>
          </div>
        </div>

        <p className="banner-disclosure" style={{ marginTop: "0.75rem" }}>
          <strong>Full Demo Liquidity Disclosure:</strong> {proof.demoParticipantsDisclosure.note}
        </p>
      </section>

      {kmsProgress && (
        <section className="inline-feedback mono" role="status">
          <strong>Zama Coprocessor Status:</strong> {kmsProgress}
        </section>
      )}

      {verifyError && (
        <section className="isolation-notice" role="status">
          <strong>Live Verification Error:</strong> {verifyError}
        </section>
      )}

      {/* Scenarios A, B, C with Live KMS Public-Decrypt Re-Verification */}
      <section className="panel" aria-label="Live BSC Testnet batch receipts and KMS verifier">
        <div className="panel-head">
          <h2>Live Settled &amp; Fast-Cancelled Batches (BscScan + Live KMS Re-Verification)</h2>
          <span className="mono muted-inline">Relayer v2 · FHE.checkSignatures()</span>
        </div>

        {proof.batches.length === 0 ? (
          <p className="panel-subcopy mono">No live Chain 97 batch records indexed yet.</p>
        ) : (
          <div className="proof-scenarios-grid">
            {proof.batches.map((b) => {
              const settleAct = b.keeperActions.find((a) => a.kind === "settle");
              const clearActs = b.keeperActions.filter((a) => a.kind === "clearStep");
              const claimActs = b.keeperActions.filter((a) => a.kind === "claim" || a.kind === "claimRefund");
              const verified = verifiedMap[b.batchId];
              const isSettled = b.finalState === 5;

              return (
                <article key={b.id} className="receipt-card" style={{ padding: "1rem" }}>
                  <div className="receipt-top mono" style={{ marginBottom: "0.5rem" }}>
                    <strong>
                      Scenario {b.id} · Batch #{b.batchId} — {b.name}
                    </strong>
                    <span className={`state-tag ${isSettled ? "state-settled" : "state-refunding"}`}>
                      {isSettled ? "SETTLED" : "REFUNDING"}
                    </span>
                  </div>

                  <div className="receipt-meta mono" style={{ flexWrap: "wrap", gap: "0.75rem" }}>
                    <span>
                      Orders: {b.orders.filter((o) => o.side === "buy").length} bids /{" "}
                      {b.orders.filter((o) => o.side === "sell").length} asks (
                      {b.orderSourceLabel ?? "disclosed demo MM"})
                    </span>
                    {isSettled && b.clearingPrice !== undefined ? (
                      <>
                        <span>
                          Uniform p*: <strong>{formatUsdPrice(b.clearingPrice)}</strong> (k*={b.result.k})
                        </span>
                        <span>
                          Matched Volume T: <strong>{formatLots(b.result.volume)} lots</strong>
                        </span>
                        <span>
                          Rationed: {b.result.buyersRationed ? "Buyers" : "Sellers"} (A_p={b.result.priority}, A_lvl=
                          {b.result.level})
                        </span>
                      </>
                    ) : (
                      <span>0-HCU Sub-Quorum Fast-Cancel ({clearActs.length} clearStep tx)</span>
                    )}
                  </div>

                  {b.externalDecryptSummary && (
                    <div className="decrypted-box mono" style={{ marginTop: "0.55rem" }}>
                      {b.externalDecryptSummary}
                    </div>
                  )}

                  <div className="address-chips mono" style={{ marginTop: "0.6rem" }}>
                    {settleAct?.txHash && (
                      <a href={`${explorer}/tx/${settleAct.txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                        KMS settle() tx: {shortenHash(settleAct.txHash, 8, 6)} ↗
                      </a>
                    )}
                    {clearActs.length > 0 && clearActs[0].txHash && (
                      <a href={`${explorer}/tx/${clearActs[0].txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                        clearStep ({clearActs.length} tx): {shortenHash(clearActs[0].txHash, 6, 4)} ↗
                      </a>
                    )}
                    {claimActs.length > 0 && claimActs[0].txHash && (
                      <a href={`${explorer}/tx/${claimActs[0].txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                        {isSettled ? `claim chunks (${claimActs.length} tx)` : `claimRefund (${claimActs.length} tx)`}:{" "}
                        {shortenHash(claimActs[0].txHash, 6, 4)} ↗
                      </a>
                    )}
                    {b.orders[0] && (
                      <a href={`${explorer}/tx/${b.orders[0].txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                        Order #{b.orders[0].orderId} tx: {shortenHash(b.orders[0].txHash, 6, 4)} ↗
                      </a>
                    )}
                  </div>

                  {isSettled && b.handles.length === 6 && (
                    <div style={{ marginTop: "0.75rem" }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={verifyingBatch === b.batchId}
                        onClick={() => void handleReverifyBatchKms(b)}
                      >
                        {verifyingBatch === b.batchId
                          ? "Querying Zama KMS Relayer v2..."
                          : "Re-Verify Live KMS Public Decryption (Zero Wallet)"}
                      </button>

                      {verified && (
                        <div className="decrypted-box mono" style={{ marginTop: "0.6rem" }}>
                          <div>
                            <strong>
                              {verified.allMatch ? "EXACT 6/6 MATCH" : "MISMATCH"}
                            </strong>{" "}
                            · Live KMS decrypt in {verified.decryptMs} ms ({verified.proofBytes}-byte threshold proof
                            {verified.attempts > 1 ? ` · ${verified.attempts} attempts` : ""})
                          </div>
                          <div>
                            On-Chain result(): ok={String(verified.onChain.ok)}, k*={verified.onChain.k}, T=
                            {verified.onChain.volume}, buyersRationed={String(verified.onChain.buyersRationed)}, A_p=
                            {verified.onChain.priority}, A_lvl={verified.onChain.level}
                          </div>
                          <div>
                            Live KMS Decrypt : ok={String(verified.kms.ok)}, k*={verified.kms.k}, T={verified.kms.volume},
                            buyersRationed={String(verified.kms.buyersRationed)}, A_p={verified.kms.priority}, A_lvl=
                            {verified.kms.level}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Scenario D: Selective Disclosure + Side-by-Side Public vs KMS + Live BNB_ACL_HOST */}
      {proof.disclosure && (
        <section className="panel" aria-label="Selective disclosure and live ACL audit">
          <div className="panel-head">
            <h2>Scenario D · Selective Compliance Disclosure &amp; Live BNB_ACL_HOST Verification</h2>
            <a
              href={`${explorer}/tx/${proof.disclosure.discloseTx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link mono"
            >
              disclose(#{proof.disclosure.orderId}, auditor) tx ↗
            </a>
          </div>
          <p className="panel-subcopy">
            Order #{proof.disclosure.orderId} (Batch #{proof.disclosure.batchId}) was selectively disclosed on-chain by its
            owner to an independent auditor via <code>disclose(orderId, auditor)</code>. Both the owner and authorized
            auditor decrypted identical plaintexts via Zama EIP-712 <code>userDecrypt</code>, while an unauthorized
            stranger was blocked by on-chain ACL (<code>persistAllowed == false</code>).
          </p>

          <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
            <table className="data-table mono">
              <thead>
                <tr>
                  <th>Order #{proof.disclosure.orderId} Field</th>
                  <th>Public Chain View (BscScan / Observer)</th>
                  <th>Owner KMS Decrypt ({proof.disclosure.ownerDecryptMs} ms)</th>
                  <th>Disclosed Auditor KMS Decrypt ({proof.disclosure.auditorDecryptMs} ms)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Limit Level (euint8)</td>
                  <td>{shortenHash(proof.disclosure.handles.limit, 12, 6)}</td>
                  <td>L{proof.disclosure.ownerDecrypted.limit} ({formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)})</td>
                  <td>L{proof.disclosure.auditorDecrypted.limit} ({formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)})</td>
                </tr>
                <tr>
                  <td>Quantity (euint64)</td>
                  <td>{shortenHash(proof.disclosure.handles.q, 12, 6)}</td>
                  <td>{formatLots(proof.disclosure.ownerDecrypted.q)} lots</td>
                  <td>{formatLots(proof.disclosure.auditorDecrypted.q)} lots</td>
                </tr>
                <tr>
                  <td>Escrowed cUSDC (euint64)</td>
                  <td>{shortenHash(proof.disclosure.handles.escrow, 12, 6)}</td>
                  <td>{formatRawUsdc(proof.disclosure.ownerDecrypted.escrow)}</td>
                  <td>{formatRawUsdc(proof.disclosure.auditorDecrypted.escrow)}</td>
                </tr>
                <tr>
                  <td>Settled Fill (euint64)</td>
                  <td>{shortenHash(proof.disclosure.handles.fill, 12, 6)}</td>
                  <td>{formatLots(proof.disclosure.ownerDecrypted.fill)} lots</td>
                  <td>{formatLots(proof.disclosure.auditorDecrypted.fill)} lots</td>
                </tr>
                <tr>
                  <td>Payment &amp; Refund (euint64)</td>
                  <td>{shortenHash(proof.disclosure.handles.refund, 12, 6)}</td>
                  <td>
                    Paid {formatRawUsdc(proof.disclosure.ownerDecrypted.payment)} · Refund{" "}
                    {formatRawUsdc(proof.disclosure.ownerDecrypted.refund)}
                  </td>
                  <td>
                    Paid {formatRawUsdc(proof.disclosure.auditorDecrypted.payment)} · Refund{" "}
                    {formatRawUsdc(proof.disclosure.auditorDecrypted.refund)}
                  </td>
                </tr>
                <tr>
                  <td>Price Improvement (Surplus)</td>
                  <td>Hidden (individual limit encrypted)</td>
                  <td colSpan={2}>
                    <strong>
                      +{formatRawUsdc(proof.disclosure.priceImprovement.totalSavingsRawUsdc)} (
                      +{proof.disclosure.priceImprovement.improvementPct}% vs limit{" "}
                      {formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)} at uniform p*=
                      {formatUsdPrice(proof.disclosure.priceImprovement.clearingPriceUsd)})
                    </strong>
                  </td>
                </tr>
                <tr>
                  <td>Unauthorized Stranger ({shortenHash(proof.disclosure.stranger, 6, 4)})</td>
                  <td colSpan={3}>
                    <strong>BLOCKED:</strong> {proof.disclosure.strangerRejection.mechanism}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="viewer-grant-box" style={{ marginTop: "0.75rem" }}>
            <label htmlFor="judge-acl-addr">
              Live On-Chain <code>BNB_ACL_HOST.persistAllowed(fillHandle, addr)</code> Check (Optional: paste your own 0x address)
            </label>
            <div className="input-action-row">
              <input
                id="judge-acl-addr"
                type="text"
                className="input mono"
                value={customJudgeAddr}
                onChange={(e) => setCustomJudgeAddr(e.target.value)}
                placeholder="Optional 0x address to prove persistAllowed == false live"
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={aclChecking}
                onClick={() => void handleCheckLiveAcl()}
              >
                {aclChecking ? "Reading BNB_ACL_HOST..." : "Query Live BNB_ACL_HOST (Zero Wallet)"}
              </button>
            </div>
            {aclError && <p className="inline-feedback mono">{aclError}</p>}
            {aclLiveResult && (
              <div className="decrypted-box mono" style={{ marginTop: "0.5rem" }}>
                <span>
                  Owner ({shortenHash(proof.disclosure.owner, 6, 4)}):{" "}
                  <strong>{String(aclLiveResult.owner)}</strong> · Disclosed Auditor (
                  {shortenHash(proof.disclosure.auditor, 6, 4)}):{" "}
                  <strong>{String(aclLiveResult.auditor)}</strong> · Stranger (
                  {shortenHash(proof.disclosure.stranger, 6, 4)}):{" "}
                  <strong>{String(aclLiveResult.stranger)}</strong>
                </span>
                {aclLiveResult.custom && (
                  <span>
                    Your Address ({shortenHash(aclLiveResult.custom.address, 6, 4)}):{" "}
                    <strong>{String(aclLiveResult.custom.allowed)}</strong>
                  </span>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Live On-Chain Forensic Diff (Calldata Length & Gas Side-Channel Proof) */}
      <section className="panel" aria-label="Live on-chain forensic calldata and gas diff">
        <div className="panel-head">
          <div>
            <h2>Live On-Chain Forensic Diff — Zero Size / Price Side-Channel</h2>
            <p className="panel-subcopy">
              Fetch two live BSC Testnet (Chain 97) orders with completely different lot quantities and limit ticks directly via RPC and compare their on-chain calldata byte length and gas usage.
            </p>
          </div>
          <span className="mono muted-inline">Live Chain-97 RPC Diff</span>
        </div>

        <div className="input-action-row" style={{ marginTop: "0.6rem" }}>
          <select
            aria-label="Select Chain-97 order pair for forensic diff"
            className="input mono"
            value={forensicPairIdx}
            onChange={(e) => {
              setForensicPairIdx(Number(e.target.value));
              setForensicDiff(null);
            }}
          >
            {forensicPairs.map((pair, idx) => (
              <option key={pair.label} value={idx}>
                {pair.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={forensicBusy}
            onClick={() => void handleRunForensicDiff()}
          >
            {forensicBusy ? "Fetching Chain-97 Txs..." : "Run Live Forensic Diff (Zero Wallet)"}
          </button>
        </div>

        {forensicError && <p className="inline-feedback mono">{forensicError}</p>}

        {forensicDiff && (
          <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
            <table className="data-table mono">
              <thead>
                <tr>
                  <th>Forensic Metric (Live Chain 97)</th>
                  <th>{activeForensicPair.descA}</th>
                  <th>{activeForensicPair.descB}</th>
                  <th>Observed Delta</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Transaction Hash</td>
                  <td>
                    <a href={`${explorer}/tx/${forensicDiff.txA.txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                      {shortenHash(forensicDiff.txA.txHash, 8, 6)} ↗
                    </a>
                  </td>
                  <td>
                    <a href={`${explorer}/tx/${forensicDiff.txB.txHash}`} target="_blank" rel="noopener noreferrer" className="footer-link">
                      {shortenHash(forensicDiff.txB.txHash, 8, 6)} ↗
                    </a>
                  </td>
                  <td>Blocks {forensicDiff.txA.blockNumber} / {forensicDiff.txB.blockNumber}</td>
                </tr>
                <tr>
                  <td>Function Selector</td>
                  <td>{forensicDiff.txA.selector}</td>
                  <td>{forensicDiff.txB.selector}</td>
                  <td><strong>{forensicDiff.sameSelector ? "IDENTICAL SELECTOR" : "CROSS-SIDE (buy vs sell)"}</strong></td>
                </tr>
                <tr>
                  <td>Calldata Payload Length</td>
                  <td>{forensicDiff.txA.calldataBytes} bytes</td>
                  <td>{forensicDiff.txB.calldataBytes} bytes</td>
                  <td>
                    <strong>
                      {forensicDiff.calldataByteDelta === 0
                        ? "0 bytes delta (IDENTICAL)"
                        : `${forensicDiff.calldataByteDelta} bytes`}
                    </strong>
                  </td>
                </tr>
                <tr>
                  <td>On-Chain Gas Used</td>
                  <td>{forensicDiff.txA.gasUsed.toLocaleString("en-US")}</td>
                  <td>{forensicDiff.txB.gasUsed.toLocaleString("en-US")}</td>
                  <td>
                    <strong>
                      {forensicDiff.gasUsedDelta.toLocaleString("en-US")} gas ({forensicDiff.gasUsedDeltaPct}%)
                    </strong>
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="privacy-tip" style={{ marginTop: "0.45rem" }}>
              <strong>Interpretation:</strong> Fixed 5-bit encrypted price mux + constant 32-level FHE accumulation produce{" "}
              <strong>0-byte calldata variance</strong> across completely different order sizes and limit levels. The fixed ~124k gas difference between the first order on a side and subsequent orders comes from constant initialization vs. accumulation paths on empty buckets, and tiny ~4–24 gas differences between later orders reflect random zero/non-zero ciphertext byte counts in calldata — never the encrypted quantity or limit price.
            </p>
          </div>
        )}
      </section>

      {/* Academic & Peer Architecture Benchmark Matrix + BNB 5 Exposure Surfaces */}
      <section className="panel" aria-label="Academic foundations and confidential execution comparison">
        <div className="panel-head">
          <div>
            <h2>Academic Foundations &amp; Confidential Execution Benchmark</h2>
            <p className="panel-subcopy">
              Why Callbook Exchange combines 60s frequent batch auctions with permanently encrypted 32-level orderbooks (<code>DL_k</code>/<code>SL_k</code> never decrypted) — benchmarked against peer-reviewed market-microstructure research and live peer designs.
            </p>
          </div>
          <span className="mono muted-inline">QJE &apos;15 · ACM EC &apos;25 · arXiv 2025–2026</span>
        </div>

        <div className="table-wrap" style={{ marginTop: "0.7rem" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Execution Architecture</th>
                <th>Price Discovery</th>
                <th>Orderbook Confidentiality</th>
                <th>Trust &amp; Liveness</th>
                <th>Academic / Security Basis</th>
              </tr>
            </thead>
            <tbody>
              {ARCHITECTURE_BENCHMARK_MATRIX.map((row) => (
                <tr key={row.protocolModel}>
                  <th scope="row">{row.protocolModel}</th>
                  <td>{row.priceDiscovery}</td>
                  <td>{row.bookConfidentiality}</td>
                  <td>{row.trustAndLiveness}</td>
                  <td>{row.academicReference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="desk-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", marginTop: "0.75rem" }}>
          {ACADEMIC_CITATIONS.map((cite) => (
            <div key={cite.id} className="receipt-card" style={{ padding: "0.85rem" }}>
              <div className="mono muted-inline" style={{ fontSize: "0.75rem" }}>
                [{cite.id}] {cite.venue}
              </div>
              <div style={{ fontWeight: 600, marginTop: "0.2rem" }}>{cite.title}</div>
              <div className="muted-inline" style={{ fontSize: "0.8rem", marginBottom: "0.35rem" }}>
                {cite.authors}
              </div>
              <p className="panel-subcopy" style={{ margin: 0 }}>
                {cite.relevanceToCallbook}
              </p>
            </div>
          ))}
        </div>

        <p className="privacy-tip" style={{ marginTop: "0.65rem" }}>
          <strong>BNB Chain Privacy Whitepaper Coverage ({BNB_FIVE_EXPOSURE_SURFACES.length}/5 Exposure Surfaces):</strong>{" "}
          Identity, Balances, Selective Disclosure, Transaction Graph, and Intent &amp; Execution — full breakdown and revocable{" "}
          <code>BNB_ACL_HOST</code> delegation panel available in the <em>Visibility &amp; Readiness</em> tab.
        </p>
      </section>

      {/* Honest Residual Leakage & Agent Zero-Backend Disclosure */}
      <section className="panel" aria-label="Honest observer inference and agent selective disclosure">
        <div className="panel-head">
          <h2>What an External Observer Can &amp; Cannot Infer (Honest Residual Leakage)</h2>
          <span className="mono muted-inline">Confidentiality Design</span>
        </div>
        <div className="desk-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
          <div className="receipt-card" style={{ padding: "0.9rem" }}>
            <h3 style={{ marginTop: 0 }}>What Public Clearing Totals Reveal</h3>
            <p className="panel-subcopy">
              Every settled batch publishes a fixed 6-field tuple (<code>ok, k*, T, buyersRationed, A_p, A_lvl</code>).
              An observer can compute the marginal-tier total <code>A_lvl - A_p</code>. In a thin batch where only one
              external trader trades alongside disclosed demo market-maker wallets, subtracting known demo sizes bounds
              that external order&apos;s size. Production privacy scales with independent external liquidity.
            </p>
          </div>
          <div className="receipt-card" style={{ padding: "0.9rem" }}>
            <h3 style={{ marginTop: 0 }}>Zero-Backend Agent Disclosure &amp; Binance .ai Agent ID</h3>
            <p className="panel-subcopy">
              Built by{" "}
              <a href={SIDECOO_AGENT_IDENTITY.websiteUrl} target="_blank" rel="noopener noreferrer" className="footer-link mono">
                {SIDECOO_AGENT_IDENTITY.teamName}
              </a>{" "}
              (Binance Wallet Official Agent ID <strong>{SIDECOO_AGENT_IDENTITY.binanceAgentIdRank}</strong> · Pioneer{" "}
              <strong>{SIDECOO_AGENT_IDENTITY.binancePioneerRank}</strong>). Autonomous AI agents submit encrypted orders
              with their BSC key and authorize human operators or compliance sub-ledgers via per-order{" "}
              <code>TwoSidedMarket.disclose(orderId, viewer)</code> (immutable, &le;3 viewers) or contract-scoped revocable{" "}
              <code>BNB_ACL_HOST.delegateForUserDecryption()</code> (Goldsky <code>zama.decrypted_transfers</code> ready).
              Protocol specs:{" "}
              <a href="/skill.md" target="_blank" rel="noopener noreferrer" className="footer-link mono">
                /skill.md
              </a>{" "}
              ·{" "}
              <a href="/llms.txt" target="_blank" rel="noopener noreferrer" className="footer-link mono">
                /llms.txt
              </a>
              .
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
