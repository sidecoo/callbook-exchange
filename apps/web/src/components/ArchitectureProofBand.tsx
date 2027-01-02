import { CHAIN_56_ADDRESSES } from "../contracts/abi";
import {
  BSC_MAINNET_SANDWICH_CASE,
  CALLBOOK_ARCHITECTURE_SPECS,
} from "../data/academicBenchmarks";
import { CHAIN_56_LIVE_DEPLOYMENT } from "../data/readiness";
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
  const live56 = CHAIN_56_LIVE_DEPLOYMENT;
  const wrap56 = live56.depositAndWrapProof;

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

      {/* LIVE BSC MAINNET (CHAIN 56) ZAMA FHEVM DEPLOYMENT & depositAndWrap PROOF */}
      <article
        id="bsc-mainnet-proof-card"
        className="mainnet-live-card"
        aria-label="BSC Mainnet Chain 56 live Zama FHEVM deployment and depositAndWrap proof"
      >
        <div className="crack-card-head">
          <div>
            <span className="badge badge-bid mono">
              LIVE ON BSC MAINNET (CHAIN 56) · 4/4 SOURCIFY VERIFIED · ZAMA PROTOCOL ID {live56.protocolId}
            </span>
            <h3 style={{ marginTop: "6px" }}>
              BSC Mainnet (Chain 56) Zama FHEVM Base Deployment &amp; Live <code>depositAndWrap</code> Proof
            </h3>
            <p className="panel-subcopy">
              Deployed and verified on BSC Mainnet (Chain 56, 4/4 Sourcify + live <code>euint64</code> wrap);
              interactive sealed-order trading runs on BSC Testnet (Chain 97). Base contracts deployed on blocks{" "}
              <code>{live56.blockRange}</code> (<code>{live56.totalGasUsed.toLocaleString()}</code> gas @{" "}
              {live56.gasPriceGwei} gwei = <code>{live56.gasCostBnb}</code>) against Zama&apos;s live Chain-56{" "}
              <code>{live56.zamaHostStack.acl.version}</code>,{" "}
              <code>{live56.zamaHostStack.executor.version}</code>,{" "}
              <code>{live56.zamaHostStack.kmsVerifier.version}</code> ({live56.zamaHostStack.kmsVerifier.quorum} quorum),
              and <code>{live56.zamaHostStack.hcuLimit.version}</code> (20M/5M).
            </p>
          </div>
          <a
            href={wrap56.bscscanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm mono"
          >
            Live depositAndWrap Tx ↗
          </a>
        </div>

        <div className="mainnet-wrap-strip mono">
          <div>
            <span className="muted-label">Live depositAndWrap(0.0001 BNB)</span>
            <a
              href={wrap56.bscscanUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link"
            >
              {shortenHash(wrap56.txHash, 10, 8)} ↗
            </a>
            <span className="muted-inline">
              Block #{wrap56.blockNumber.toLocaleString()} · {wrap56.gasUsed.toLocaleString()} gas
            </span>
          </div>
          <div>
            <span className="muted-label">Minted Chain-56 euint64 Handle</span>
            <strong className="text-bid" title={wrap56.mintedHandle}>
              {shortenHash(wrap56.mintedHandle, 12, 8)}
            </strong>
            <span className="muted-inline">Underlying: Official WBNB ({shortenHash(live56.underlyingWbnb, 6, 4)})</span>
          </div>
          <div>
            <span className="muted-label">Live Chain-56 ACL v0.5.0 Verdict</span>
            <strong className="text-bid">isAllowed(deployer) = true</strong>
            <span className="muted-inline">cWBNB = true · stranger = false (ACL denied)</span>
          </div>
          <div>
            <span className="muted-label">Chain-56 HCULimit &amp; Protocol ID</span>
            <strong>protocolId = 1 · 20M / 5M</strong>
            <span className="muted-inline">Re-verified on every npm run verify:live</span>
          </div>
        </div>

        <div className="mainnet-contracts-grid mono">
          {live56.contracts.map((c) => (
            <div key={c.address} className="mainnet-contract-tile">
              <div className="mainnet-contract-top">
                <strong>{c.name}</strong>
                <span className="badge badge-bid">Sourcify {c.sourcifyMatch}</span>
              </div>
              <div className="mainnet-contract-addr" title={c.address}>
                {shortenHash(c.address, 10, 8)} · Block #{c.blockNumber.toLocaleString()}
              </div>
              <div className="muted-inline">{c.role}</div>
              <div className="mainnet-contract-links">
                <a
                  href={c.bscscanUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-link"
                >
                  BscScan ↗
                </a>
                <span>·</span>
                <a
                  href={c.sourcifyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-link"
                >
                  Sourcify ↗
                </a>
                <span>·</span>
                <a
                  href={`${mainnetExplorer}/tx/${c.deployTx}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-link"
                >
                  Deploy Tx ↗
                </a>
              </div>
            </div>
          ))}
        </div>

        <p className="banner-disclosure" style={{ marginTop: "0.5rem" }}>
          <strong>Honest Mainnet Scope:</strong> {live56.honestScopeNote}
        </p>
      </article>
    </section>
  );
}
