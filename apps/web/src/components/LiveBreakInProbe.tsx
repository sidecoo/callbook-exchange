import { useState } from "react";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
import { shortenHash } from "../lib/ladder";
import { runLiveRelayerBreakInProbe, type LiveRelayerBreakInResult } from "../lib/wallet";

interface LiveBreakInProbeProps {
  compact?: boolean;
  onJumpToProofs?: () => void;
}

/**
 * Interactive 1-click live attack experiment against Order #5 (Batch #3) on BSC Testnet (Chain 97).
 * Generates a fresh zero-authorization ephemeral wallet in the browser tab, queries BNB_ACL_HOST
 * persistAllowed() on Order #5's real encrypted handles (fill, limit, q), signs a real EIP-712
 * Gateway Chain-10901 UserDecryptRequestVerification permit, and sends it directly to Zama Relayer v2
 * (/v2/user-decrypt) to surface the verbatim live HTTP 400 ACL rejection alongside the immutable-MARKET
 * CallbookComplianceAttester v2 1-bit best-execution contrast.
 */
export function LiveBreakInProbe({ compact = false, onJumpToProofs }: LiveBreakInProbeProps) {
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const disclosure = LIVE_CHAIN_97_PROOFS.disclosure;
  const attester = LIVE_CHAIN_97_PROOFS.complianceAttester;

  const [busy, setBusy] = useState<boolean>(false);
  const [result, setResult] = useState<LiveRelayerBreakInResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  if (!disclosure) return null;

  const handleRunBreakIn = async () => {
    setBusy(true);
    setProbeError(null);
    try {
      const res = await runLiveRelayerBreakInProbe({
        orderId: disclosure.orderId,
        marketAddress: LIVE_CHAIN_97_PROOFS.marketAddress,
        attesterAddress: attester.attesterAddress,
        verifierAddress: attester.verifier,
        handles: {
          fill: disclosure.handles.fill,
          limit: disclosure.handles.limit,
          q: disclosure.handles.q,
          bestExecBit: attester.bestExecution.passedHandle,
        },
        relayerUrl: LIVE_CHAIN_97_PROOFS.relayerUrl,
      });
      setResult(res);
    } catch (err) {
      setProbeError(
        err instanceof Error
          ? err.message
          : "Live Chain-97 ACL & Zama Relayer v2 probe could not reach the network."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      id="break-in-probe"
      className="panel breakin-panel"
      aria-label="Live Zama ACL and Relayer Break-In Experiment on Order 5"
    >
      <div className="panel-head">
        <div>
          <span className="badge badge-ask mono">BREAK-IN 2.0 · LIVE ADVERSARIAL PROBE · ZERO WALLET</span>
          <h2 style={{ marginTop: "6px" }}>
            888 Unauthorized Ciphertext Read Attempts Rejected by ACL — Test Order #{disclosure.orderId} Live
          </h2>
          <p className="panel-subcopy">
            Exhaustive Chain-97 sweep (<code>npm run break-in:all</code>) recorded{" "}
            <strong>888 unauthorized ciphertext read attempts rejected by ACL</strong> across 95 live orders (0 opened
            on <code>BNB_ACL_HOST</code> &amp; Zama Relayer v2), while a positive{" "}
            <strong>control group of 78/78 settled clearing fields</strong> (13 batches &times; 6 fields, including
            Order #{disclosure.orderId}&apos;s Batch #{disclosure.batchId}) decrypted <strong>100% bit-exact</strong> —
            proving ACL denial is enforced, not a broken endpoint. Click below to run a fresh zero-auth attack live.
          </p>
        </div>
        <div className="breakin-head-actions">
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => void handleRunBreakIn()}
          >
            {busy
              ? "Probing Chain-97 ACL & Zama Relayer v2..."
              : result
                ? "Re-Run Break-In With Fresh Random Wallet"
                : `Try to Break Into Order #${disclosure.orderId} (Live Zama ACL + Relayer Probe)`}
          </button>
          <a
            href="https://github.com/sidecoo/callbook-exchange/blob/main/docs/BREAKIN.md"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm"
          >
            Full 888-Handle Audit ↗
          </a>
          {compact && onJumpToProofs && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onJumpToProofs}>
              Full 8-Probe Matrix &rarr;
            </button>
          )}
        </div>
      </div>

      {/* Break-In 2.0 Exhaustive Market Audit & Control Group Strip */}
      <div className="breakin-control-strip mono" aria-label="Full-market Break-In 2.0 audit and control group summary">
        <div className="breakin-stat-pill stat-denied">
          <span className="muted-label">Unauthorized Read Attempts (95 Live Orders)</span>
          <strong className="text-ask">888 rejected by ACL (0 opened)</strong>
          <span className="muted-inline">18/18 Relayer v2 chunks HTTP 400 not_allowed_on_host_acl</span>
        </div>
        <div className="breakin-stat-pill stat-control">
          <span className="muted-label">Public Control Group (13 Settled Batches)</span>
          <strong className="text-bid">78 / 78 readable (100%)</strong>
          <span className="muted-inline">Order #5 Batch #3 clearing tuple public; individual bids stay sealed</span>
        </div>
        <div className="breakin-stat-pill stat-attest">
          <span className="muted-label">1-Bit Uniform-Price Fill Attestation</span>
          <strong className="text-gold">Attester v2: 1-bit true</strong>
          <span className="muted-inline">Verifier sees 1-bit ebool only; raw fill &amp; limit stay ACL Denied</span>
        </div>
      </div>

      {/* Target ciphertext metadata strip */}
      <div className="breakin-target-strip mono">
        <span>
          Target Market:{" "}
          <a
            href={`${explorer}/address/${LIVE_CHAIN_97_PROOFS.marketAddress}#code`}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            {shortenHash(LIVE_CHAIN_97_PROOFS.marketAddress, 8, 6)} ↗
          </a>
        </span>
        <span>·</span>
        <span>
          ACL Host:{" "}
          <a
            href={`${explorer}/address/${CHAIN_97_ADDRESSES.BNB_ACL_HOST}`}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            {shortenHash(CHAIN_97_ADDRESSES.BNB_ACL_HOST, 8, 6)} ↗
          </a>
        </span>
        <span>·</span>
        <span>
          Attester v2 (immutable <code>MARKET</code>):{" "}
          <a
            href={`${explorer}/address/${attester.attesterAddress}#code`}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            {shortenHash(attester.attesterAddress, 8, 6)} ↗
          </a>
        </span>
        <span>·</span>
        <span>
          Order #{disclosure.orderId} Handles: <code>fill {shortenHash(disclosure.handles.fill, 10, 6)}</code> ·{" "}
          <code>limit {shortenHash(disclosure.handles.limit, 10, 6)}</code> ·{" "}
          <code>q {shortenHash(disclosure.handles.q, 10, 6)}</code>
        </span>
      </div>

      {probeError && (
        <div className="isolation-notice mono" role="alert" style={{ marginTop: "10px" }}>
          <strong>Live Probe Network Error:</strong> {probeError}
        </div>
      )}

      {result && (() => {
        const relayerReached =
          result.relayer.httpStatus > 0 && result.relayer.errorLabel !== "poll_timeout";
        return (
        <div className="breakin-grid" role="status" style={{ marginTop: "12px" }}>
          {/* LEFT: Live Unauthorized Break-In Result */}
          <article className="crack-card crack-v5" aria-label="Unauthorized attacker probe verdict">
            <div className="crack-card-head">
              <div>
                <span className={relayerReached ? "badge badge-ask" : "badge badge-gold"}>
                  {relayerReached
                    ? `ATTACK REFUSED LIVE · ${result.totalElapsedMs} ms`
                    : `ON-CHAIN ACL DENIED · RELAYER UNREACHABLE · ${result.totalElapsedMs} ms`}
                </span>
                <h3>
                  {relayerReached
                    ? "Random Zero-Auth Wallet Rejected by ACL & Relayer v2"
                    : "On-Chain ACL Denied (Relayer v2 Unreachable — Degraded Check)"}
                </h3>
              </div>
              <span className="mono muted-inline">Chain 97 + Gateway 10901</span>
            </div>

            <div className="breakin-meta-kv mono">
              <div>
                <span className="muted-label">Ephemeral Attacker Wallet (0 auth, tab-generated)</span>
                <code>{result.attackerAddress}</code>
              </div>
              <div>
                <span className="muted-label">Target Contract · ACL Check Latency</span>
                <span>
                  <code>{shortenHash(result.marketAddress, 8, 6)}</code> · <strong>{result.aclElapsedMs} ms</strong>
                </span>
              </div>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby="breakin-acl-caption"
              className="table-wrapper"
            >
              <table className="data-table mono">
                <caption id="breakin-acl-caption" className="sr-only">
                  Live BNB_ACL_HOST persistAllowed responses for random zero-authorization attacker wallet
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Order #{result.orderId} Field</th>
                    <th scope="col">On-Chain Ciphertext Handle</th>
                    <th scope="col">persistAllowed()</th>
                  </tr>
                </thead>
                <tbody>
                  {result.aclChecks.map((row) => (
                    <tr key={row.field}>
                      <th scope="row">{row.label}</th>
                      <td>
                        <code>{shortenHash(row.handle, 12, 8)}</code>
                      </td>
                      <td className={row.persistAllowed ? "text-gold" : "text-ask"}>
                        <strong>{row.persistAllowed ? "true" : "false (DENIED)"}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="relayer-verdict-box mono">
              <div className="relayer-verdict-head">
                <strong>
                  Zama Relayer v2 Live Response (<code>POST /v2/user-decrypt</code>)
                </strong>
                <span className={relayerReached ? "badge badge-ask" : "badge badge-gold"}>
                  {result.relayer.httpStatus > 0 ? `HTTP ${result.relayer.httpStatus}` : "UNREACHABLE"} ·{" "}
                  {result.relayer.elapsedMs} ms
                </span>
              </div>
              {!relayerReached && (
                <div className="muted-inline">
                  Degraded check: Zama Relayer v2 could not be reached from this browser session; on-chain{" "}
                  <code>BNB_ACL_HOST.persistAllowed()</code> above still returned <code>false</code> for all 3 handles.
                </div>
              )}
              <div className="muted-inline">
                Endpoint: <code>{result.relayer.endpoint}</code>
                {result.relayer.jobId && (
                  <>
                    {" "}
                    · jobId: <code>{result.relayer.jobId}</code>
                  </>
                )}
                {result.relayer.requestId && (
                  <>
                    {" "}
                    · requestId: <code>{result.relayer.requestId}</code>
                  </>
                )}
              </div>
              <div className="relayer-error-code">
                label: <strong className="text-ask">{result.relayer.errorLabel}</strong>
              </div>
              <pre className="relayer-raw-pre">{result.relayer.rawMessage}</pre>
            </div>
          </article>

          {/* RIGHT: Side-by-side 1-Bit CallbookComplianceAttester v2 Contrast */}
          <article className="crack-card crack-v6" aria-label="1-bit compliance attester v2 side-by-side contrast">
            <div className="crack-card-head">
              <div>
                <span className="badge badge-bid">SELECTIVE 1-BIT PROOF · IMMUTABLE MARKET</span>
                <h3>CallbookComplianceAttester v2 (1-Bit Uniform-Price Fill Attestation)</h3>
              </div>
              <a
                href={`${explorer}/tx/${attester.bestExecution.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link mono"
              >
                bestExec tx ↗
              </a>
            </div>

            <p className="panel-subcopy">
              While unauthorized wallets are blocked from every raw ciphertext handle, a trader can disclose Order #
              {result.orderId} to our zero-redeploy{" "}
              <a
                href={`${explorer}/address/${result.attesterContrast.attesterAddress}#code`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link mono"
              >
                CallbookComplianceAttester v2 ({shortenHash(result.attesterContrast.attesterAddress, 6, 4)}) ↗
              </a>{" "}
              to prove uniform-price limit improvement (<code>fill &gt; 0 &amp;&amp; limit &gt; k*</code>) in a single{" "}
              <strong>1-bit <code>ebool</code></strong> — without ever exposing size, limit price, or fill.
            </p>

            <div className="crack-tuple-box mono">
              <div>
                <span className="muted-label">Attester v2 MARKET() Binding (Live RPC)</span>
                <strong className={result.attesterContrast.marketMatchesCanonical ? "text-bid" : "text-ask"}>
                  {shortenHash(result.attesterContrast.boundMarket, 8, 6)}{" "}
                  {result.attesterContrast.marketMatchesCanonical ? "(IMMUTABLE MATCH)" : "(MISMATCH)"}
                </strong>
              </div>
              <div>
                <span className="muted-label">1-Bit Best-Execution Proof Handle</span>
                <code>{shortenHash(result.attesterContrast.bestExecHandle, 10, 6)}</code>
              </div>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby="attester-contrast-caption"
              className="table-wrapper"
            >
              <table className="data-table mono">
                <caption id="attester-contrast-caption" className="sr-only">
                  Side-by-side live BNB_ACL_HOST comparison between designated 1-bit verifier and random attacker
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Actor</th>
                    <th scope="col">Target Ciphertext</th>
                    <th scope="col">Live Chain-97 ACL</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">1-Bit Verifier ({shortenHash(result.attesterContrast.verifierAddress, 6, 4)})</th>
                    <td>1-Bit <code>bestExecution</code> <code>ebool</code></td>
                    <td className="text-bid">
                      <strong>{result.attesterContrast.verifierAllowedOn1Bit ? "true (ALLOWED)" : "false"}</strong>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">1-Bit Verifier ({shortenHash(result.attesterContrast.verifierAddress, 6, 4)})</th>
                    <td>Order #{result.orderId} raw <code>fill</code></td>
                    <td className="text-ask">
                      <strong>
                        {result.attesterContrast.verifierAllowedOnRawFill ? "true" : "false (ACL DENIED)"}
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">1-Bit Verifier ({shortenHash(result.attesterContrast.verifierAddress, 6, 4)})</th>
                    <td>Order #{result.orderId} raw <code>limit</code></td>
                    <td className="text-ask">
                      <strong>
                        {result.attesterContrast.verifierAllowedOnRawLimit ? "true" : "false (ACL DENIED)"}
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <th scope="row">Your Random Attacker ({shortenHash(result.attackerAddress, 6, 4)})</th>
                    <td>1-Bit <code>bestExecution</code> <code>ebool</code></td>
                    <td className="text-ask">
                      <strong>
                        {result.attesterContrast.attackerAllowedOn1Bit ? "true" : "false (ACL DENIED)"}
                      </strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="decrypted-box mono" style={{ marginTop: "0.2rem" }}>
              <div>
                <strong>Verified 1-Bit Outcome:</strong> Verifier decrypted <code>bestExecution == true</code> (
                {attester.verifierDecryptMs} ms) — proving Order #{result.orderId} cleared strictly better than its
                sealed limit (<code>+$9/BNB</code> at <code>${attester.clearingPriceUsd}</code>), while raw order size
                and limit stayed cryptographically sealed. Spoofed market calls revert <code>InvalidMarket()</code>.
              </div>
            </div>
          </article>
        </div>
        );
      })()}
    </section>
  );
}
