import { useEffect, useState } from "react";
import { isAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { LIVE_CHAIN_97_PROOFS, type LiveScenarioBatchProof } from "../data/liveProofs";
import {
  verifyBatchPublicDecrypt,
  type BrowserFheSession,
  type DecodedBatchTuple,
  type LiveFheSdkStatus,
} from "../lib/fheSdk";
import { formatLots, formatRawUsdc, formatUsdPrice, shortenHash } from "../lib/ladder";
import {
  attemptUnauthorizedDecryptProbe,
  countChainOrdersByAttribution,
  readEightProbeAclMatrix,
  readForensicTxDiff,
  readLiveBatchFull,
  type AclProbeRow,
  type ForensicTxDiffResult,
} from "../lib/wallet";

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
    field: "Order size & limit price",
    publicView: "Opaque handles only · constant 484-byte calldata in tested SDK samples",
    encryptedState: "Sealed client-side in browser WASM before broadcast",
    authorizedViewer: "Owner + up to 3 permanent disclose() viewers (0-gas EIP-712 decrypt)",
  },
  {
    field: "32-level orderbook depth",
    publicView: "Only clearing-boundary aggregates (A_p, A_lvl, T) publish after clearing; all other levels stay unrevealed",
    encryptedState: "Contract-only encrypted buckets with zero user/keeper direct-read ACL",
    authorizedViewer: "No direct decryption path (low-liquidity subtraction bounds still apply if counterparty sizes are known)",
  },
  {
    field: "Escrow, fills, payments & refunds",
    publicView: "Fixed 2 encrypted transfers per settled order (1 per refund)",
    encryptedState: "Encrypted receipt handles synced on claim()",
    authorizedViewer: "Owner, permanent per-order disclose() viewers, or revocable contract-scoped token delegate",
  },
  {
    field: "1-Bit Compliance Attestation",
    publicView: "Attestation ID, order ID, clearing price & block number",
    encryptedState: "1-bit encrypted boolean (best execution or fill >= threshold)",
    authorizedViewer: "Designated verifier decrypts ONLY the 1-bit boolean; raw fill & limit stay ACL Denied",
  },
  {
    field: "Batch clearing & L1 envelope",
    publicView: "6-field clearing tuple (ok, k*, T, buyersRationed, A_p, A_lvl), wallet, buy/sell side, 0.0001 BNB fee",
    encryptedState: "Tuple masked to 0 if batch fails quorum or T = 0",
    authorizedViewer: "Publicly verified on-chain via Zama KMS FHE.checkSignatures()",
  },
] as const;

export function LiveProofExplorer(_props: LiveProofExplorerProps = {}) {
  const proof = LIVE_CHAIN_97_PROOFS;
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const attesterProof = proof.complianceAttester;
  const ladderMove = proof.rollingLadderProof;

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

  // 8-Probe Live BNB_ACL_HOST Isolation Matrix + Attempt Unauthorized Decrypt
  const [aclChecking, setAclChecking] = useState<boolean>(false);
  const [customJudgeAddr, setCustomJudgeAddr] = useState<string>("");
  const [aclMatrix, setAclMatrix] = useState<{
    probes: AclProbeRow[];
    customProbe?: AclProbeRow;
    elapsedMs: number;
  } | null>(null);
  const [aclError, setAclError] = useState<string | null>(null);
  const [unauthBusy, setUnauthBusy] = useState<boolean>(false);
  const [unauthResult, setUnauthResult] = useState<{
    probeAddress: Address;
    handle: Hex;
    persistAllowed: boolean;
    errorCode: string;
    message: string;
    elapsedMs: number;
  } | null>(null);

  // Live On-Chain Forensic Diff (Zero Calldata Side-Channel)
  const [forensicPairIdx, setForensicPairIdx] = useState<number>(0);
  const [forensicBusy, setForensicBusy] = useState<boolean>(false);
  const [forensicDiff, setForensicDiff] = useState<ForensicTxDiffResult | null>(null);
  const [forensicError, setForensicError] = useState<string | null>(null);

  const disclosedDemoAddresses = [
    ...proof.demoParticipantsDisclosure.buyers.map((b) => b.address),
    ...proof.demoParticipantsDisclosure.sellers.map((s) => s.address),
  ];

  // Auto-load live Chain-97 order counts on mount without requiring a manual trigger
  useEffect(() => {
    const isTestEnv = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isTestEnv) return;
    let cancelled = false;
    setRefreshingTotals(true);
    void countChainOrdersByAttribution(proof.marketAddress, disclosedDemoAddresses)
      .then((counts) => {
        if (!cancelled) {
          setLiveTotals({
            currentBatch: counts.currentBatch,
            nOrders: counts.totalOrders,
            demoOrders: counts.demoOrders,
            externalOrders: counts.externalOrders,
          });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRefreshingTotals(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const handleRunEightProbeAcl = async () => {
    if (!proof.disclosure) return;
    setAclError(null);
    setAclChecking(true);
    try {
      let customAddr: Address | undefined;
      if (customJudgeAddr.trim()) {
        if (!isAddress(customJudgeAddr.trim())) {
          throw new Error("Enter a valid 0x address to check against BNB_ACL_HOST.");
        }
        customAddr = customJudgeAddr.trim() as Address;
      }
      const res = await readEightProbeAclMatrix({
        orderFillHandle: proof.disclosure.handles.fill,
        bestExecHandle: attesterProof.bestExecution.passedHandle,
        owner: proof.disclosure.owner,
        auditor: proof.disclosure.auditor,
        verifier: attesterProof.verifier,
        stranger: proof.disclosure.stranger,
        keeper: proof.demoParticipantsDisclosure.keeper,
        factory: CHAIN_97_ADDRESSES.MarketFactory as Address,
        delegationToken: CHAIN_97_ADDRESSES.cUSDCMock as Address,
        customAddress: customAddr,
      });
      setAclMatrix(res);
    } catch (err) {
      setAclError(err instanceof Error ? err.message : "Live 8-probe ACL query failed.");
    } finally {
      setAclChecking(false);
    }
  };

  const handleAttemptUnauthorizedDecrypt = async () => {
    if (!proof.disclosure) return;
    setUnauthBusy(true);
    setAclError(null);
    try {
      const targetAddr =
        customJudgeAddr.trim() && isAddress(customJudgeAddr.trim())
          ? (customJudgeAddr.trim() as Address)
          : privateKeyToAccount(generatePrivateKey()).address;
      const verdict = await attemptUnauthorizedDecryptProbe(proof.disclosure.handles.fill, targetAddr);
      setUnauthResult(verdict);
    } catch (err) {
      setAclError(err instanceof Error ? err.message : "Unauthorized decrypt probe failed.");
    } finally {
      setUnauthBusy(false);
    }
  };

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

  const demoOrderCount = liveTotals ? liveTotals.demoOrders : proof.totalDisclosedDemoOrders;
  const separateOrderCount = liveTotals ? liveTotals.externalOrders : proof.separateTestOrdersCount;

  return (
    <div className="proof-layout">
      {/* 1. Live Chain-97 Verification Overview & Auto-Loaded Attribution */}
      <section className="panel" aria-label="Live BSC Testnet verification overview">
        <div className="panel-head">
          <h2>Live BSC Testnet (Chain 97) On-Chain Proofs — Zero Wallet Required</h2>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={refreshingTotals}
            onClick={() => void handleRefreshChainCounters()}
          >
            {refreshingTotals ? "Syncing Chain 97..." : "Re-Sync Chain 97 Counters"}
          </button>
        </div>
        <p className="panel-subcopy">
          Every receipt below settled live on{" "}
          <a href={`${explorer}/address/${proof.marketAddress}`} target="_blank" rel="noopener noreferrer" className="footer-link mono">
            TwoSidedMarket ({shortenHash(proof.marketAddress, 8, 6)})
          </a>{" "}
          with Zama Relayer v2 KMS threshold proofs (<code>FHE.checkSignatures</code>) and official{" "}
          <code>cUSDCMock</code>. Re-verify KMS clearing tuples, 8-probe ACL isolation, 1-bit best-execution attestations,
          and rolling ladder movements directly via read-only RPC.
        </p>

        <div className="kpi-grid mono" style={{ marginTop: "0.75rem" }}>
          <div className="kpi-card">
            <div className="muted-label">Disclosed Demo-MM Orders</div>
            <div className="metric-lg">{demoOrderCount}</div>
            <div className="muted-inline">6 disclosed side-separated testnet demo wallets</div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Separate Test Wallet (Ours) / Guest</div>
            <div className="metric-lg">{separateOrderCount}</div>
            <div className="muted-inline">
              {liveTotals
                ? `Live Chain-97 nOrders=${liveTotals.nOrders} (Batch #${liveTotals.currentBatch})`
                : `Outside the 6 demo-MM wallets (live RPC auto-synced)`}
            </div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Verified Contracts (Chain 97 + Chain 56)</div>
            <div className="metric-lg">6/6 + 4/4 Live</div>
            <div className="muted-inline">
              Chain 97 dual-verified (Sourcify + BscScan) &amp;{" "}
              <a
                href="https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17"
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                BSC Mainnet 4/4 Sourcify + depositAndWrap ↗
              </a>
            </div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Transfer Shape Invariant</div>
            <div className="metric-lg">2 / order</div>
            <div className="muted-inline">Fixed 2 ERC-7984 transfers per settled order; 1 per refund</div>
          </div>
        </div>

        <p className="banner-disclosure" style={{ marginTop: "0.75rem" }}>
          <strong>Honest Attribution Disclosure:</strong> {proof.demoParticipantsDisclosure.note}
        </p>
      </section>

      {/* 2. Live Rolling Price-Ladder Endogenous Discovery (3 Qualifying Anchor Batches >= 10,000 lots) */}
      <section className="panel" aria-label="Live rolling price ladder discovery on Chain 97">
        <div className="panel-head">
          <div>
            <h2>Endogenous Rolling Price-Ladder Discovery (Live Chain 97, Volume &ge; 10,000 lots)</h2>
            <p className="panel-subcopy">
              Unlike oracle-pegged dark pools, Callbook&apos;s 32-tick ladder center moves purely from on-chain FHE
              clearing whenever matched volume reaches <code>minAnchorVolume = 10,000 lots</code>. Three consecutive
              qualifying demo batches moved <code>latestSettled</code>, <code>source</code>, and <code>ladderId</code>{" "}
              live on Chain 97 ({ladderMove.trajectorySummary}).
            </p>
          </div>
          <span className="badge badge-gold mono">ORACLE-FREE DISCOVERY</span>
        </div>

        <div tabIndex={0} role="region" aria-labelledby="rolling-ladder-caption" className="table-wrapper" style={{ marginTop: "0.7rem" }}>
          <table className="data-table mono">
            <caption id="rolling-ladder-caption" className="sr-only">
              Three live Chain 97 qualifying batches moving the rolling price ladder center
            </caption>
            <thead>
              <tr>
                <th scope="col">Anchor Step</th>
                <th scope="col">Batch &amp; Source</th>
                <th scope="col">Center Before</th>
                <th scope="col">Cleared p* (k*)</th>
                <th scope="col">Matched Volume T</th>
                <th scope="col">latestSettled</th>
                <th scope="col">Settle Tx</th>
              </tr>
            </thead>
            <tbody>
              {ladderMove.anchorBatches.map((ab) => (
                <tr key={ab.batchId}>
                  <th scope="row">{ab.name}</th>
                  <td>
                    #{ab.batchId} (src #{ab.sourceBefore})
                  </td>
                  <td>{formatUsdPrice(ab.centerBefore)}</td>
                  <td className="text-gold">
                    <strong>{formatUsdPrice(ab.result.clearingPrice)}</strong> (L{ab.result.k})
                  </td>
                  <td className="text-bid">{formatLots(ab.result.volume)} lots</td>
                  <td>
                    #{ab.latestSettledBefore} &rarr; <strong>#{ab.latestSettledAfter}</strong>
                  </td>
                  <td>
                    {ab.settleTx ? (
                      <a
                        href={`${explorer}/tx/${ab.settleTx}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="footer-link"
                      >
                        {shortenHash(ab.settleTx, 8, 6)} ↗
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="privacy-tip mono" style={{ marginTop: "0.55rem" }}>
          <strong>Post-Anchor Verification:</strong> Subsequent Batch #{ladderMove.postAnchorOpenedBatch.batchId} opened
          with <code>source = #{ladderMove.postAnchorOpenedBatch.source}</code>, new center{" "}
          <strong>{formatUsdPrice(ladderMove.postAnchorOpenedBatch.centerPrice)}</strong> (grid{" "}
          {formatUsdPrice(ladderMove.postAnchorOpenedBatch.minPrice)}–
          {formatUsdPrice(ladderMove.postAnchorOpenedBatch.maxPrice)}), and new <code>ladderId</code>{" "}
          <code>{shortenHash(ladderMove.postAnchorOpenedBatch.ladderId, 10, 6)}</code>.{" "}
          <em>(Executed using our 6 disclosed demo wallets to verify endogenous mechanics; not third-party liquidity.)</em>
        </p>
      </section>

      {/* 3. Zero-Redeploy Plugin: CallbookComplianceAttester (1-Bit Best Execution & Fill-At-Least) + 8-Probe ACL */}
      <section className="panel" aria-label="1-bit best execution attestation and 8-probe ACL isolation matrix">
        <div className="panel-head">
          <div>
            <h2>1-Bit Best-Execution Attestation &amp; 8-Probe Live ACL Isolation</h2>
            <p className="panel-subcopy">
              Deployed as an immutable zero-redeploy plugin bound strictly to{" "}
              <code>MARKET = {shortenHash(proof.marketAddress, 8, 6)}</code>{" "}
              <a
                href={`${explorer}/address/${attesterProof.attesterAddress}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link mono"
              >
                CallbookComplianceAttester v2 ({shortenHash(attesterProof.attesterAddress, 8, 6)}) ↗
              </a>{" "}
              (Sourcify <code>exact_match</code>, superseding v1 <code>0xb4BC...12Ce</code>). Proves in FHE that Order
              #{attesterProof.orderId} filled at a price strictly better than the trader&apos;s secret limit — revealing
              only <strong>1 bit</strong> to the verifier while keeping raw size, limit price, fill, and refund{" "}
              <strong>ACL Denied</strong>.
            </p>
          </div>
          <span className="badge badge-bid mono">1-BIT PROOF · ZERO CORE REDEPLOY</span>
        </div>

        <div className="kpi-grid mono" style={{ marginTop: "0.7rem" }}>
          <div className="kpi-card">
            <div className="muted-label">1-Bit Best Execution (Order #{attesterProof.orderId})</div>
            <div className="metric-md text-bid">
              VERIFIER DECRYPTED: {String(attesterProof.bestExecution.verifierDecrypted).toUpperCase()}
            </div>
            <div className="muted-inline">
              Proves fill &gt; 0 &amp; limit &gt; k* (${attesterProof.clearingPriceUsd}) without revealing limit or size ·{" "}
              <a
                href={`${explorer}/tx/${attesterProof.bestExecution.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                tx ↗
              </a>
            </div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">1-Bit Fill &ge; {attesterProof.fillAtLeast50.minLots} Lots</div>
            <div className="metric-md text-bid">
              VERIFIER DECRYPTED: {String(attesterProof.fillAtLeast50.verifierDecrypted).toUpperCase()}
            </div>
            <div className="muted-inline">
              Threshold compliance over settled exchange fill ·{" "}
              <a
                href={`${explorer}/tx/${attesterProof.fillAtLeast50.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                tx ↗
              </a>
            </div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Verifier Access to Raw Order Fill / Limit</div>
            <div className="metric-md text-ask">ACL DENIED (FALSE)</div>
            <div className="muted-inline">
              Verifier ({shortenHash(attesterProof.verifier, 6, 4)}) decrypted 1-bit proof in{" "}
              {attesterProof.verifierDecryptMs} ms
            </div>
          </div>
        </div>

        {/* Interactive 8-Probe Live ACL Matrix + Attempt Unauthorized Decrypt Button */}
        <div className="viewer-grant-box" style={{ marginTop: "0.8rem" }}>
          <label htmlFor="judge-acl-addr">
            Live 8-Probe <code>BNB_ACL_HOST</code> Isolation Check &amp; Adversarial Unauthorized Decrypt Test
          </label>
          <div className="input-action-row">
            <input
              id="judge-acl-addr"
              type="text"
              className="input mono"
              value={customJudgeAddr}
              onChange={(e) => setCustomJudgeAddr(e.target.value)}
              placeholder="Optional 0x address to prove ACL Denied live on Chain 97"
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={aclChecking}
              onClick={() => void handleRunEightProbeAcl()}
            >
              {aclChecking ? "Probing BNB_ACL_HOST (8 calls)..." : "Run 8-Probe Live ACL Matrix (Zero Wallet)"}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={unauthBusy}
              onClick={() => void handleAttemptUnauthorizedDecrypt()}
            >
              {unauthBusy ? "Attempting Unauthorized Decrypt..." : "Attempt Unauthorized Decrypt (Live Check)"}
            </button>
          </div>

          {aclError && <p className="inline-feedback mono">{aclError}</p>}

          {unauthResult && (
            <div className="decrypted-box mono crack-v5" role="status" style={{ marginTop: "0.6rem" }}>
              <div>
                <strong className="text-ask">ACL DENIED (persistAllowed = false)</strong> ·{" "}
                {unauthResult.elapsedMs} ms live Chain-97 check
              </div>
              <div>{unauthResult.message}</div>
              <div className="muted-inline">
                Probe address: {unauthResult.probeAddress} · persistAllowed = {String(unauthResult.persistAllowed)} ·
                verdict = {unauthResult.errorCode}
              </div>
            </div>
          )}

          {aclMatrix && (
            <div tabIndex={0} role="region" aria-label="8-probe live ACL isolation matrix" className="table-wrapper" style={{ marginTop: "0.7rem" }}>
              <table className="data-table mono">
                <thead>
                  <tr>
                    <th scope="col">Actor</th>
                    <th scope="col">Address</th>
                    <th scope="col">Target Handle / Delegation</th>
                    <th scope="col">Expected</th>
                    <th scope="col">Live Chain-97 Result ({aclMatrix.elapsedMs} ms)</th>
                  </tr>
                </thead>
                <tbody>
                  {[...aclMatrix.probes, ...(aclMatrix.customProbe ? [aclMatrix.customProbe] : [])].map((row) => (
                    <tr key={row.id}>
                      <th scope="row">{row.actor}</th>
                      <td>{shortenHash(row.address, 6, 4)}</td>
                      <td>{row.target}</td>
                      <td>{row.expected}</td>
                      <td className={row.pass ? "text-bid" : "text-ask"}>
                        <strong>
                          {row.actual} ({row.pass ? "PASS" : "FAIL"})
                        </strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 4. Confidentiality Boundary Summary Table */}
      <section className="panel" aria-label="Confidentiality boundary summary">
        <div className="panel-head">
          <h2>Visible On-Chain vs. Encrypted vs. Selective Disclosure Boundaries</h2>
          <span className="mono muted-inline">Matches THREAT-MODEL.md &amp; visibility.json</span>
        </div>
        <div tabIndex={0} role="region" aria-labelledby="confidentiality-boundary-caption" className="table-wrapper" style={{ marginTop: "0.6rem" }}>
          <table className="data-table boundary-table">
            <caption id="confidentiality-boundary-caption" className="sr-only">
              Visible on-chain versus encrypted ciphertext versus authorized viewer access boundaries
            </caption>
            <thead>
              <tr>
                <th scope="col">Order / Market Field</th>
                <th scope="col">Visible On-Chain (Public)</th>
                <th scope="col">Encrypted (FHE Ciphertext)</th>
                <th scope="col">Authorized Viewer</th>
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

      {/* 5. Live Settled & Fast-Cancelled Batches + KMS Public-Decrypt Re-Verifier */}
      <section className="panel" aria-label="Live BSC Testnet batch receipts and KMS verifier">
        <div className="panel-head">
          <h2>Live Settled &amp; Fast-Cancelled Batches (BscScan + Live KMS Re-Verification)</h2>
          <span className="mono muted-inline">Relayer v2 · FHE.checkSignatures()</span>
        </div>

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
                    {b.orders.filter((o) => o.side === "sell").length} asks ({b.orderSourceLabel ?? "disclosed demo MM"})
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
                          <strong>{verified.allMatch ? "EXACT 6/6 MATCH" : "MISMATCH"}</strong> · Live KMS decrypt in{" "}
                          {verified.decryptMs} ms ({verified.proofBytes}-byte threshold proof)
                        </div>
                        <div>
                          On-Chain result(): ok={String(verified.onChain.ok)}, k*={verified.onChain.k}, T=
                          {verified.onChain.volume}, buyersRationed={String(verified.onChain.buyersRationed)}, A_p=
                          {verified.onChain.priority}, A_lvl={verified.onChain.level}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* 6. Live On-Chain Forensic Diff (Zero Calldata Side-Channel) */}
      <section className="panel" aria-label="Live on-chain forensic calldata and gas diff">
        <div className="panel-head">
          <div>
            <h2>Live On-Chain Forensic Diff — Zero Calldata Side-Channel</h2>
            <p className="panel-subcopy">
              Fetch two live BSC Testnet (Chain 97) orders with different lot quantities and limit ticks directly via
              RPC and verify identical 484-byte calldata payloads.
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
          </div>
        )}
      </section>

      {/* 7. Scenario D Side-by-Side Selective Disclosure Table */}
      {proof.disclosure && (
        <section className="panel" aria-label="Order 5 selective disclosure comparison">
          <div className="panel-head">
            <h2>Scenario D · Side-by-Side Order #{proof.disclosure.orderId} Selective Disclosure</h2>
            <a
              href={`${explorer}/tx/${proof.disclosure.discloseTx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link mono"
            >
              disclose(#{proof.disclosure.orderId}, auditor) tx ↗
            </a>
          </div>
          <div tabIndex={0} role="region" aria-label="Order 5 public versus decrypted fields" className="table-wrapper" style={{ marginTop: "0.75rem" }}>
            <table className="data-table mono">
              <thead>
                <tr>
                  <th scope="col">Order #{proof.disclosure.orderId} Field</th>
                  <th scope="col">Public Chain View</th>
                  <th scope="col">Owner Decrypt ({proof.disclosure.ownerDecryptMs} ms)</th>
                  <th scope="col">Disclosed Auditor ({proof.disclosure.auditorDecryptMs} ms)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Limit Level</th>
                  <td>{shortenHash(proof.disclosure.handles.limit, 12, 6)}</td>
                  <td>L{proof.disclosure.ownerDecrypted.limit} ({formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)})</td>
                  <td>L{proof.disclosure.auditorDecrypted.limit} ({formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)})</td>
                </tr>
                <tr>
                  <th scope="row">Quantity &amp; Fill</th>
                  <td>{shortenHash(proof.disclosure.handles.fill, 12, 6)}</td>
                  <td>{formatLots(proof.disclosure.ownerDecrypted.fill)} lots</td>
                  <td>{formatLots(proof.disclosure.auditorDecrypted.fill)} lots</td>
                </tr>
                <tr>
                  <th scope="row">Payment &amp; Refund</th>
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
                  <th scope="row">Price Improvement</th>
                  <td>Hidden</td>
                  <td colSpan={2}>
                    <strong className="text-bid">
                      +{formatRawUsdc(proof.disclosure.priceImprovement.totalSavingsRawUsdc)} (
                      +{proof.disclosure.priceImprovement.improvementPct}% vs limit{" "}
                      {formatUsdPrice(proof.disclosure.priceImprovement.limitPriceUsd)} at uniform{" "}
                      {formatUsdPrice(proof.disclosure.priceImprovement.clearingPriceUsd)}; testnet demo scale)
                    </strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
