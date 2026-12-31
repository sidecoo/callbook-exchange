import { CHAIN_56_ADDRESSES } from "../contracts/abi";
import {
  BSC_MAINNET_SANDWICH_CASE,
  CALLBOOK_ARCHITECTURE_SPECS,
} from "../data/academicBenchmarks";
import { shortenHash } from "../lib/ladder";

/**
 * First-screen grounded market evidence + objective architecture specification sheet:
 *   1. Real BSC Mainnet (Chain 56) PancakeSwap V2 sandwich attack verified directly via RPC
 *      (Block 139,925,428, GOAT/WBNB, consecutive txIndex 4 -> 5 -> 6, 0-wei V2 residual),
 *      framed honestly alongside our 72h BSC launch-sniping measurement.
 *   2. Objective Callbook Exchange architecture spec sheet (Zero External Oracles, O(1) clearing
 *      & 1,024 orders/side, 60s sealed batch, 1-Bit Attester v2, 0-Wallet Guest Trade, 20/20 CSPRNG handles).
 */
export function ArchitectureProofBand() {
  const sw = BSC_MAINNET_SANDWICH_CASE;
  const mainnetExplorer = CHAIN_56_ADDRESSES.EXPLORER_URL;

  return (
    <section
      className="panel spec-band-panel"
      aria-label="BSC Mainnet execution leakage case and Callbook Exchange architecture specifications"
    >
      <div className="panel-head">
        <div>
          <span className="badge badge-gold mono">REAL BSC MAINNET EVIDENCE &amp; ARCHITECTURE SPECS</span>
          <h2 style={{ marginTop: "6px" }}>
            Measured BSC Mainnet Extraction vs. Callbook Exchange Specifications
          </h2>
          <p className="panel-subcopy">
            On public BSC order flow, visible pending swaps and block-0 launch sniping extract measurable value from
            traders. Below is a real, on-chain verifiable PancakeSwap V2 sandwich from our 72h BSC Mainnet dataset
            paired with Callbook Exchange&apos;s immutable FHE architecture specifications.
          </p>
        </div>
      </div>

      <div className="spec-band-grid">
        {/* LEFT: Real BSC Mainnet PancakeSwap V2 Sandwich Case */}
        <article className="crack-card crack-v5" aria-label="Real BSC Mainnet PancakeSwap V2 sandwich example">
          <div className="crack-card-head">
            <div>
              <span className="badge badge-ask">BSC MAINNET BLOCK #{sw.blockNumber.toLocaleString()}</span>
              <h3>
                {sw.dex} ({sw.pairLabel}) · Real Sandwich Trace
              </h3>
            </div>
            <a
              href={`${mainnetExplorer}/block/${sw.blockNumber}`}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link mono"
            >
              Block {sw.blockNumber.toLocaleString()} ↗
            </a>
          </div>

          <div className="crack-tuple-box mono">
            <div>
              <span className="muted-label">Victim Output Shortfall</span>
              <strong className="text-ask">-{sw.outputShortfallBps} bps</strong>
            </div>
            <div>
              <span className="muted-label">Execution Price Penalty</span>
              <strong className="text-ask">+{sw.executionPricePenaltyBps} bps</strong>
            </div>
            <div>
              <span className="muted-label">Victim Swap / Value Lost</span>
              <strong>
                {sw.victimWbnbIn} &rarr; <span className="text-ask">-{sw.victimLossWbnb}</span>
              </strong>
            </div>
            <div>
              <span className="muted-label">Consecutive Ordering &amp; Formula Residual</span>
              <strong>
                txIndex {sw.frontrunTxIndex} &rarr; {sw.victimTxIndex} &rarr; {sw.backrunTxIndex} ({sw.formulaResidualWei}{" "}
                wei residual)
              </strong>
            </div>
          </div>

          <div className="sandwich-tx-list mono">
            <div className="sandwich-tx-row">
              <span className="badge badge-ask">1. FRONTRUN (idx {sw.frontrunTxIndex})</span>
              <span>
                Attacker buys with <strong>{sw.frontrunWbnbIn}</strong> into{" "}
                <code>{shortenHash(sw.pairAddress, 8, 6)}</code>
              </span>
              <a
                href={`${mainnetExplorer}/tx/${sw.frontrunTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                {shortenHash(sw.frontrunTx, 10, 6)} ↗
              </a>
            </div>
            <div className="sandwich-tx-row">
              <span className="badge badge-gold">2. VICTIM (idx {sw.victimTxIndex})</span>
              <span>
                Received <strong>{sw.victimActualTokensOut}</strong> vs fair{" "}
                <strong>{sw.victimFairTokensOut}</strong>
              </span>
              <a
                href={`${mainnetExplorer}/tx/${sw.victimTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                {shortenHash(sw.victimTx, 10, 6)} ↗
              </a>
            </div>
            <div className="sandwich-tx-row">
              <span className="badge badge-ask">3. BACKRUN (idx {sw.backrunTxIndex})</span>
              <span>
                Same attacker vault (<code>{shortenHash(sw.attackerVault, 6, 4)}</code>) dumps for{" "}
                <strong>{sw.backrunWbnbOut}</strong>
              </span>
              <a
                href={`${mainnetExplorer}/tx/${sw.backrunTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                {shortenHash(sw.backrunTx, 10, 6)} ↗
              </a>
            </div>
          </div>

          <p className="banner-disclosure" style={{ marginTop: "0.2rem" }}>
            <strong>Honest BSC Scope:</strong> {sw.empiricalWindowNote}
          </p>
        </article>

        {/* RIGHT: Objective Callbook Exchange Architecture Specification Table */}
        <article className="crack-card crack-v6" aria-label="Callbook Exchange architecture specifications">
          <div className="crack-card-head">
            <div>
              <span className="badge badge-bid">PROTOCOL SPECIFICATION SHEET</span>
              <h3>Callbook Exchange — Verified Architecture</h3>
            </div>
            <span className="mono muted-inline">Immutable · Admin-Free · Chain 97</span>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="callbook-spec-table-caption"
            className="table-wrapper"
          >
            <table className="data-table spec-sheet-table">
              <caption id="callbook-spec-table-caption" className="sr-only">
                Callbook Exchange architecture specifications and on-chain verification evidence
              </caption>
              <thead>
                <tr>
                  <th scope="col">Capability</th>
                  <th scope="col">Callbook Exchange Specification</th>
                  <th scope="col">Verified Evidence</th>
                </tr>
              </thead>
              <tbody>
                {CALLBOOK_ARCHITECTURE_SPECS.map((row) => (
                  <tr key={row.dimension}>
                    <th scope="row">{row.dimension}</th>
                    <td>{row.callbookSpec}</td>
                    <td className="mono">{row.verificationEvidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </div>
    </section>
  );
}
