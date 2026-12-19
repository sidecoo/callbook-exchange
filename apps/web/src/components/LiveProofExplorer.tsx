import { useState } from "react";
import { isAddress, type Address } from "viem";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { LIVE_CHAIN_97_PROOFS, type LiveScenarioBatchProof } from "../data/liveProofs";
import { verifyBatchPublicDecrypt, type DecodedBatchTuple } from "../lib/fheSdk";
import { formatLots, formatRawUsdc, formatUsdPrice, shortenHash } from "../lib/ladder";
import {
  countChainOrdersByAttribution,
  readAclPersistAllowed,
  readLiveBatchFull,
} from "../lib/wallet";

interface BatchVerificationResult {
  batchId: number;
  decryptMs: number;
  onChain: DecodedBatchTuple;
  kms: DecodedBatchTuple;
  allMatch: boolean;
  proofBytes: number;
}

export function LiveProofExplorer() {
  const proof = LIVE_CHAIN_97_PROOFS;
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;

  const [verifyingBatch, setVerifyingBatch] = useState<number | null>(null);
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

  const handleReverifyBatchKms = async (batch: LiveScenarioBatchProof) => {
    setVerifyError(null);
    setVerifyingBatch(batch.batchId);
    try {
      const liveFull = await readLiveBatchFull(proof.marketAddress, BigInt(batch.batchId));
      const handlesToDecrypt = liveFull.handles.length === 6 ? liveFull.handles : batch.handles;
      const kmsRes = await verifyBatchPublicDecrypt(handlesToDecrypt);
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
          onChain,
          kms,
          allMatch,
          proofBytes: (kmsRes.proof.length - 2) / 2,
        },
      }));
    } catch (err) {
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
      {/* Header & Honest Two-Column Accounting */}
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
            <div className="muted-label">External Testnet Orders</div>
            <div className="metric-lg">{externalOrderCount !== null ? externalOrderCount : "Click Refresh"}</div>
            <div className="muted-inline">
              {liveTotals ? `Total on-chain nOrders=${liveTotals.nOrders} (Batch #${liveTotals.currentBatch})` : "Separated from demo liquidity"}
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
                            · Live KMS decrypt in {verified.decryptMs} ms ({verified.proofBytes}-byte threshold proof)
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
            <h3 style={{ marginTop: 0 }}>Zero-Backend Agent Selective Disclosure</h3>
            <p className="panel-subcopy">
              Autonomous AI agents do not need a centralized pairing server to report fills to their human operator.
              An agent submits encrypted orders with its BSC key and calls{" "}
              <code>TwoSidedMarket.disclose(orderId, humanOwner)</code> (up to 3 viewers). The human connects their
              own wallet here to decrypt fills and surplus directly from Zama KMS. Protocol specs for agents:{" "}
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
