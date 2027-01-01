import { useState } from "react";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { BNB_FIVE_EXPOSURE_SURFACES } from "../data/academicBenchmarks";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
import { MAINNET_READINESS_MATRIX, NETWORK_ADDRESSES } from "../data/readiness";
import {
  classifyFactForActor,
  isCiphertextProtectedFact,
  REPO_EVIDENCE,
  REPO_VISIBILITY,
  type PerspectiveActor,
} from "../data/repoArtifacts";
import { shortenHash } from "../lib/ladder";
import {
  readWrapperRegistryStatus,
  type WalletSession,
  type WrapperRegistryVerification,
} from "../lib/wallet";
import { RevocableDelegationPanel } from "./RevocableDelegationPanel";

const PERSPECTIVES: { id: PerspectiveActor; label: string; summary: string }[] = [
  {
    id: "trader",
    label: "Trader (Order Owner)",
    summary:
      "Holds persistent FHE ACL on their own order size (q), limit tick (L), re-derived escrow (t), fill (x_i), payment, and refund. Cannot read other traders' orders or encrypted book totals.",
  },
  {
    id: "trader_viewer",
    label: "Authorized Viewer (disclose)",
    summary:
      "Decrypts a specific order only after its owner calls disclose(orderId, viewer) on-chain (max 3 viewers/order). Never receives access to internal book totals or other orders.",
  },
  {
    id: "public",
    label: "Public Observer / Keeper",
    summary:
      "Sees only public BSC metadata (sender, side, counts, fee, wrap/unwrap ERC-20 amounts) and the fixed 6-field clearing tuple after phase 4. Individual order details remain encrypted.",
  },
  {
    id: "rpc_provider",
    label: "RPC / Relayer",
    summary:
      "Observes network-layer metadata (requester IP address and wallet address) alongside public BSC chain data. Never sees FHE ciphertext plaintexts.",
  },
  {
    id: "zama_kms",
    label: "Zama KMS (Threshold)",
    summary:
      "Distributed threshold KMS quorum required to sign public decryptions and user re-encryptions (protocol trust assumption). Individual nodes do not hold the full decryption key.",
  },
];

interface VisibilityReadinessProps {
  wallet?: WalletSession | null;
  onConnectWallet?: () => void;
  onSwitchTestnet?: () => void;
}

export function VisibilityReadiness({
  wallet = null,
  onConnectWallet = () => {},
  onSwitchTestnet = () => {},
}: VisibilityReadinessProps) {
  const [actor, setActor] = useState<PerspectiveActor>("public");
  const [registryStatus, setRegistryStatus] = useState<WrapperRegistryVerification | null>(null);
  const [registryBusy, setRegistryBusy] = useState<boolean>(false);
  const [registryErr, setRegistryErr] = useState<string | null>(null);
  const activePerspective = PERSPECTIVES.find((p) => p.id === actor) ?? PERSPECTIVES[2];

  const handleCheckRegistry = async () => {
    setRegistryErr(null);
    setRegistryBusy(true);
    try {
      const res = await readWrapperRegistryStatus();
      setRegistryStatus(res);
    } catch (err) {
      setRegistryErr(err instanceof Error ? err.message : "Failed to query ConfidentialTokenWrappersRegistry.");
    } finally {
      setRegistryBusy(false);
    }
  };

  return (
    <div className="vis-layout">
      {/* 1. Three-Perspective Selective Visibility Matrix (from visibility.json) */}
      <section className="panel" aria-label="Three-perspective selective visibility matrix">
        <div className="panel-head">
          <div>
            <h2>Selective Visibility — Who Sees What</h2>
            <p className="panel-subcopy">
              Loaded directly from repository single-source-of-truth <code>visibility.json</code> ({REPO_VISIBILITY.facts.length} tracked data surfaces across {REPO_VISIBILITY.actors.length} actors).
            </p>
          </div>

          <div className="perspective-switch" role="group" aria-label="Select observer perspective">
            {PERSPECTIVES.map((p) => (
              <button
                key={p.id}
                type="button"
                className={actor === p.id ? "chip-btn active" : "chip-btn"}
                aria-pressed={actor === p.id}
                onClick={() => setActor(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <p className="perspective-summary">{activePerspective.summary}</p>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="visibility-table-caption"
          className="table-wrapper"
        >
          <table className="data-table visibility-table">
            <caption id="visibility-table-caption" className="sr-only">
              Selective visibility matrix for selected actor perspective
            </caption>
            <thead>
              <tr>
                <th scope="col">Data Surface / Fact</th>
                <th scope="col">{activePerspective.label}</th>
                <th scope="col">Enforcement Mechanism</th>
              </tr>
            </thead>
            <tbody>
              {REPO_VISIBILITY.facts.map((item, idx) => {
                const status = classifyFactForActor(item, actor);
                const isFheProtected = isCiphertextProtectedFact(item);
                const hiddenLabel = isFheProtected ? "HIDDEN (FHE)" : "NOT VISIBLE";
                return (
                  <tr key={idx}>
                    <th scope="row">{item.fact}</th>
                    <td className="mono">
                      <span
                        className={`vis-badge ${
                          status === "HIDDEN"
                            ? "vis-hidden"
                            : status === "GRANTED"
                              ? "vis-granted"
                              : "vis-visible"
                        }`}
                      >
                        {status === "HIDDEN"
                          ? hiddenLabel
                          : status === "GRANTED"
                            ? "GRANTED (ACL)"
                            : "VISIBLE"}
                      </span>
                    </td>
                    <td>{item.how}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 1b. Revocable Auditor Delegation + Goldsky Reconciliation */}
      <RevocableDelegationPanel
        wallet={wallet}
        onConnectWallet={onConnectWallet}
        onSwitchTestnet={onSwitchTestnet}
        liveProofSummary={LIVE_CHAIN_97_PROOFS.revocableDelegation ?? null}
      />

      {/* 1c. Official ConfidentialTokenWrappersRegistry On-Chain Verification & Goldsky Package */}
      <section className="panel" aria-label="Confidential token wrapper registry and Goldsky reconciliation">
        <div className="panel-head">
          <div>
            <h2>On-Chain Wrapper Registry &amp; Goldsky Reconciliation</h2>
            <p className="panel-subcopy">
              Verify ERC-7984 token wrappers live against Zama&apos;s Chain-97{" "}
              <code>ConfidentialTokenWrappersRegistry</code> (
              <code>{shortenHash(CHAIN_97_ADDRESSES.ConfidentialTokenWrappersRegistry, 8, 6)}</code>) and pair with{" "}
              <code>goldsky/pipeline.yaml</code> (<code>zama.decrypted_transfers</code> v1.0.0) for audit sub-ledgers.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={registryBusy}
            onClick={() => void handleCheckRegistry()}
          >
            {registryBusy ? "Querying Registry..." : "Verify Wrappers On-Chain (Zero Wallet)"}
          </button>
        </div>

        <div className="kpi-grid mono" style={{ marginTop: "0.7rem" }}>
          <div className="kpi-card">
            <div className="muted-label">Quote Token · cUSDCMock ({shortenHash(CHAIN_97_ADDRESSES.cUSDCMock, 6, 4)})</div>
            <div className="metric-md">
              <span className={`vis-badge ${registryStatus?.cUsdcValid ? "vis-visible" : "vis-granted"}`}>
                {registryStatus
                  ? registryStatus.cUsdcValid
                    ? "REGISTRY VERIFIED (LIVE TRUE)"
                    : "UNREGISTERED (LIVE FALSE)"
                  : registryErr
                    ? "CHECK FAILED"
                    : "NOT CHECKED (CLICK TO QUERY)"}
              </span>
            </div>
            <div className="muted-inline">Official Zama ERC-7984 quote wrapper (queries isConfidentialTokenValid live)</div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Base Token · cWBNB ({shortenHash(CHAIN_97_ADDRESSES.ConfidentialWBNB, 6, 4)})</div>
            <div className="metric-md">
              <span className="vis-badge vis-granted">
                {registryStatus
                  ? registryStatus.cWbnbValid
                    ? "REGISTRY VERIFIED (LIVE TRUE)"
                    : "SELF-DEPLOYED OZ v0.5.3 (LIVE FALSE)"
                  : registryErr
                    ? "CHECK FAILED"
                    : "SELF-DEPLOYED OZ v0.5.3 (NOT CHECKED)"}
              </span>
            </div>
            <div className="muted-inline">Unmodified OpenZeppelin ERC7984ERC20Wrapper (Sourcify exact_match; pending mainnet registry)</div>
          </div>
          <div className="kpi-card">
            <div className="muted-label">Audit Sub-Ledger Streaming · Goldsky Turbo</div>
            <div className="metric-md">zama.decrypted_transfers</div>
            <div className="muted-inline">Deployment-ready config in goldsky/pipeline.yaml (chain_id: 97, start_at: 149224316)</div>
          </div>
        </div>
        {registryErr && <p className="inline-feedback mono">{registryErr}</p>}
      </section>

      {/* 1d. BNB Chain Privacy Whitepaper 5 Exposure Surfaces */}
      <section className="panel" aria-label="BNB Chain Privacy Whitepaper 5 Exposure Surfaces">
        <div className="panel-head">
          <div>
            <h2>BNB Chain Privacy Whitepaper — 5 Exposure Surfaces Alignment</h2>
            <p className="panel-subcopy">
              Maps Callbook Exchange&apos;s cryptographic controls and honest residual boundaries directly onto BNB Chain&apos;s &ldquo;Public Settlement, Private Books&rdquo; framework.
            </p>
          </div>
          <span className="mono muted-inline">5/5 Surfaces Mapped</span>
        </div>

        <div tabIndex={0} role="region" aria-label="BNB Chain 5 Exposure Surfaces table" className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Exposure Surface</th>
                <th scope="col">Threat</th>
                <th scope="col">Callbook Exchange Mitigation</th>
                <th scope="col">Honest Boundary</th>
              </tr>
            </thead>
            <tbody>
              {BNB_FIVE_EXPOSURE_SURFACES.map((row) => (
                <tr key={row.surface}>
                  <th scope="row" className="mono">{row.surface}</th>
                  <td>{row.threat}</td>
                  <td>{row.callbookMitigation}</td>
                  <td>{row.honestBoundary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. Verification Evidence Ledger (from evidence.json) */}
      <section className="panel" aria-label="Verification evidence index">
        <div className="panel-head">
          <h2>Verification Evidence Ledger</h2>
          <span className="mono muted-inline">
            Direct import from repo evidence.json ({REPO_EVIDENCE.length} verified records)
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="evidence-table-caption"
          className="table-wrapper"
        >
          <table className="data-table evidence-table">
            <caption id="evidence-table-caption" className="sr-only">
              Repository verification tests, benchmarks, static analysis, and fork dry-runs
            </caption>
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col">Target / Chain</th>
                <th scope="col">Reference</th>
                <th scope="col">Verified Claim</th>
                <th scope="col">Timestamp (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {REPO_EVIDENCE.map((ev, idx) => (
                <tr key={`${ev.ref}-${idx}`}>
                  <th scope="row" className="mono">
                    <span className="badge badge-neutral">{ev.kind.toUpperCase()}</span>
                  </th>
                  <td className="mono">{ev.chain ?? "off-chain"}</td>
                  <td className="mono">{ev.ref}</td>
                  <td>{ev.what}</td>
                  <td className="mono muted-inline">{ev.at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Mainnet Readiness 2-Column Matrix (from docs/MAINNET-READINESS.md) */}
      <section className="panel" aria-label="Mainnet readiness comparison">
        <div className="panel-head">
          <div>
            <h2>Mainnet Readiness Matrix &amp; Live BSC Mainnet (Chain 56) Base Proof</h2>
            <p className="panel-subcopy">
              Deploying a production trading market to BSC Mainnet is <strong>not</strong> a one-line address swap.
              Base contracts (<code>Clearing</code>, <code>Orders</code>, <code>ConfidentialWBNB</code>,{" "}
              <code>TwoSidedMarket</code> impl) are already live and 4/4 Sourcify-verified on Chain 56 with a real{" "}
              <a
                href="https://bscscan.com/tx/0x58d3ce76d696668a40e5f707470d1742c37553d17b7e615030156df3af5c7f17"
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link mono"
              >
                depositAndWrap(0.0001 BNB) ↗
              </a>{" "}
              proof against Zama&apos;s live Chain-56 host stack, while <code>MarketFactory</code> remains fail-closed
              pending Zama&apos;s public BNB Mainnet Relayer launch and official <code>QUOTE_TOKEN</code>.
            </p>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="readiness-table-caption"
          className="table-wrapper"
        >
          <table className="data-table readiness-table">
            <caption id="readiness-table-caption" className="sr-only">
              Already verified components versus external BSC Mainnet prerequisites
            </caption>
            <thead>
              <tr>
                <th scope="col">Domain</th>
                <th scope="col">Already Verified (Local FHEVM + Live Chain 97 Settlement &amp; Fork)</th>
                <th scope="col">Mainnet-Dependent Prerequisites (BSC Mainnet, Chain 56)</th>
              </tr>
            </thead>
            <tbody>
              {MAINNET_READINESS_MATRIX.map((row) => (
                <tr key={row.area}>
                  <th scope="row">{row.area}</th>
                  <td>{row.verified}</td>
                  <td>{row.mainnetPrerequisite}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="subhead">Verified Network Addresses</h3>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="addresses-table-caption"
          className="table-wrapper"
        >
          <table className="data-table address-table">
            <caption id="addresses-table-caption" className="sr-only">
              BSC Testnet chain 97 and BSC Mainnet chain 56 protocol addresses
            </caption>
            <thead>
              <tr>
                <th scope="col">Network</th>
                <th scope="col">Asset / Contract</th>
                <th scope="col">Address</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {NETWORK_ADDRESSES.map((a) => {
                const explorerBase = a.network.includes("97")
                  ? "https://testnet.bscscan.com"
                  : "https://bscscan.com";
                return (
                  <tr key={`${a.network}-${a.asset}`}>
                    <th scope="row" className="mono">
                      {a.network}
                    </th>
                    <td>{a.asset}</td>
                    <td className="mono" title={a.address}>
                      {a.address.startsWith("0x") ? (
                        <>
                          <a
                            href={`${explorerBase}/address/${a.address}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="footer-link"
                          >
                            {shortenHash(a.address, 10, 8)} ↗
                          </a>
                          {a.sourcifyUrl && (
                            <>
                              {" · "}
                              <a
                                href={a.sourcifyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="footer-link"
                              >
                                Sourcify ↗
                              </a>
                            </>
                          )}
                        </>
                      ) : (
                        a.address
                      )}
                    </td>
                    <td>{a.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
