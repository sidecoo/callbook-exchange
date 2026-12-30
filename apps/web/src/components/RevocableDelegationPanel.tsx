import { useState } from "react";
import { isAddress, type Address } from "viem";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { shortenHash } from "../lib/ladder";
import {
  buildDelegateDecryptionTx,
  buildRevokeDelegationTx,
  readDelegationExpiration,
  sendPreparedTransaction,
  waitForTestnetReceipt,
  type WalletSession,
} from "../lib/wallet";

export interface RevocableDelegationPanelProps {
  wallet: WalletSession | null;
  onConnectWallet: () => void;
  onSwitchTestnet: () => void;
  defaultTargetContract?: Address;
  defaultDelegateAddress?: Address;
  liveProofSummary?: {
    delegator: Address;
    delegate: Address;
    tokenContract: Address;
    delegateTx: string;
    revokeTx: string;
    expirationAfterDelegate: number;
    expirationAfterRevoke: number;
  } | null;
}

const TARGET_CONTRACTS: ReadonlyArray<{ label: string; address: Address; scopeNote: string }> = [
  {
    label: "cUSDCMock (Official ERC-7984 Quote)",
    address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
    scopeNote: "Grants time-bounded read access to all your cUSDCMock transfer & balance handles (Goldsky zama.decrypted_transfers compatible).",
  },
  {
    label: "ConfidentialWBNB (cWBNB Base)",
    address: CHAIN_97_ADDRESSES.ConfidentialWBNB as Address,
    scopeNote: "Grants time-bounded read access to all your cWBNB transfer & balance handles.",
  },
  {
    label: "TwoSidedMarket (Order Receipt Contract)",
    address: CHAIN_97_ADDRESSES.TwoSidedMarket as Address,
    scopeNote: "Grants time-bounded read access to all order receipt handles owned by you on TwoSidedMarket.",
  },
];

const DURATION_OPTIONS = [
  { label: "1 hour", seconds: 3_600 },
  { label: "24 hours", seconds: 86_400 },
  { label: "7 days", seconds: 7 * 86_400 },
  { label: "30 days", seconds: 30 * 86_400 },
] as const;

export function RevocableDelegationPanel({
  wallet,
  onConnectWallet,
  onSwitchTestnet,
  defaultTargetContract = CHAIN_97_ADDRESSES.cUSDCMock as Address,
  defaultDelegateAddress,
  liveProofSummary = null,
}: RevocableDelegationPanelProps) {
  const [delegateInput, setDelegateInput] = useState<string>(defaultDelegateAddress ?? "");
  const [targetContract, setTargetContract] = useState<Address>(defaultTargetContract);
  const [durationSec, setDurationSec] = useState<number>(86_400);
  const [delegatorQueryInput, setDelegatorQueryInput] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [queriedExpiry, setQueriedExpiry] = useState<{
    delegator: string;
    delegate: string;
    contract: string;
    expirationUnix: number;
  } | null>(null);

  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const activeTargetMeta =
    TARGET_CONTRACTS.find((t) => t.address.toLowerCase() === targetContract.toLowerCase()) ?? TARGET_CONTRACTS[0];

  const handleCheckOnChainStatus = async () => {
    setStatusMsg(null);
    const delegatorAddr = (delegatorQueryInput.trim() || wallet?.address || "").trim();
    if (!isAddress(delegatorAddr)) {
      setStatusMsg("Connect a wallet or enter a valid delegator 0x address to check BNB_ACL_HOST.");
      return;
    }
    if (!isAddress(delegateInput.trim())) {
      setStatusMsg("Enter a valid delegate / compliance auditor 0x address.");
      return;
    }
    setBusy(true);
    try {
      const exp = await readDelegationExpiration(
        delegatorAddr as Address,
        delegateInput.trim() as Address,
        targetContract
      );
      setQueriedExpiry({
        delegator: delegatorAddr,
        delegate: delegateInput.trim(),
        contract: targetContract,
        expirationUnix: exp,
      });
      const nowSec = Math.floor(Date.now() / 1000);
      setStatusMsg(
        exp > nowSec
          ? `Active on BNB_ACL_HOST until ${new Date(exp * 1000).toISOString()} (unix ${exp}).`
          : exp === 0
            ? "No active delegation on BNB_ACL_HOST (expiration = 0; revoked or never granted)."
            : `Delegation expired at ${new Date(exp * 1000).toISOString()} (unix ${exp}).`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? `ACL query failed: ${err.message}` : "ACL query failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelegate = async () => {
    setStatusMsg(null);
    if (!wallet) {
      onConnectWallet();
      setStatusMsg("Connect an EIP-1193 wallet on BSC Testnet (chain 97) to delegate.");
      return;
    }
    if (!wallet.isTestnet97) {
      onSwitchTestnet();
      setStatusMsg(`Switch wallet from chain ${wallet.chainId} to BSC Testnet (chain 97).`);
      return;
    }
    if (!isAddress(delegateInput.trim())) {
      setStatusMsg("Enter a valid delegate 0x address.");
      return;
    }
    setBusy(true);
    try {
      const expirationUnix = BigInt(Math.floor(Date.now() / 1000) + durationSec);
      const tx = buildDelegateDecryptionTx(delegateInput.trim() as Address, targetContract, expirationUnix);
      setStatusMsg("Confirm IACL.delegateForUserDecryption() on BNB_ACL_HOST in wallet...");
      const hash = await sendPreparedTransaction(wallet.address, tx);
      setStatusMsg(`Waiting for Chain 97 confirmation (${shortenHash(hash)})...`);
      await waitForTestnetReceipt(hash);
      const confirmedExp = await readDelegationExpiration(
        wallet.address,
        delegateInput.trim() as Address,
        targetContract
      );
      setQueriedExpiry({
        delegator: wallet.address,
        delegate: delegateInput.trim(),
        contract: targetContract,
        expirationUnix: confirmedExp,
      });
      setStatusMsg(
        `Delegation active on BNB_ACL_HOST until ${new Date(confirmedExp * 1000).toISOString()} (tx ${shortenHash(hash)}). Revocable anytime.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? `Delegation failed: ${err.message}` : "Delegation cancelled.");
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setStatusMsg(null);
    if (!wallet) {
      onConnectWallet();
      setStatusMsg("Connect an EIP-1193 wallet on BSC Testnet (chain 97) to revoke.");
      return;
    }
    if (!wallet.isTestnet97) {
      onSwitchTestnet();
      setStatusMsg(`Switch wallet from chain ${wallet.chainId} to BSC Testnet (chain 97).`);
      return;
    }
    if (!isAddress(delegateInput.trim())) {
      setStatusMsg("Enter a valid delegate 0x address.");
      return;
    }
    setBusy(true);
    try {
      const tx = buildRevokeDelegationTx(delegateInput.trim() as Address, targetContract);
      setStatusMsg("Confirm IACL.revokeDelegationForUserDecryption() on BNB_ACL_HOST in wallet...");
      const hash = await sendPreparedTransaction(wallet.address, tx);
      setStatusMsg(`Waiting for revocation confirmation (${shortenHash(hash)})...`);
      await waitForTestnetReceipt(hash);
      const confirmedExp = await readDelegationExpiration(
        wallet.address,
        delegateInput.trim() as Address,
        targetContract
      );
      setQueriedExpiry({
        delegator: wallet.address,
        delegate: delegateInput.trim(),
        contract: targetContract,
        expirationUnix: confirmedExp,
      });
      setStatusMsg(
        `Delegation revoked on BNB_ACL_HOST (expiration=${confirmedExp}, tx ${shortenHash(hash)}).`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? `Revocation failed: ${err.message}` : "Revocation cancelled.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-label="Revocable auditor delegation via BNB_ACL_HOST">
      <div className="panel-head">
        <div>
          <h2>Revocable Auditor Delegation (Direct Zama <code>IACL</code> on <code>BNB_ACL_HOST</code>)</h2>
          <p className="panel-subcopy">
            Time-bounded, revocable read-only delegation for selective disclosure audits and Goldsky{" "}
            <code>zama.decrypted_transfers</code> sub-ledgers — distinct from permanent per-order{" "}
            <code>TwoSidedMarket.disclose(orderId, viewer)</code>.
          </p>
        </div>
        <a
          href={`${explorer}/address/${CHAIN_97_ADDRESSES.BNB_ACL_HOST}`}
          target="_blank"
          rel="noopener noreferrer"
          className="footer-link mono"
        >
          BNB_ACL_HOST {shortenHash(CHAIN_97_ADDRESSES.BNB_ACL_HOST, 6, 4)} ↗
        </a>
      </div>

      <div className="table-wrap" style={{ marginTop: "0.6rem" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Compliance Path</th>
              <th>Scope</th>
              <th>Revocability &amp; Expiry</th>
              <th>Custody / Spend Risk</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="mono">TwoSidedMarket.disclose(orderId, viewer)</th>
              <td>Single order receipt only (8 handles, max 3 viewers)</td>
              <td>Permanent on-chain <code>FHE.allow</code> (cannot revoke)</td>
              <td>Zero (read-only)</td>
            </tr>
            <tr>
              <th scope="row" className="mono">IACL.delegateForUserDecryption(...)</th>
              <td>All handles readable by you on the selected contract (<code>cUSDCMock</code> / <code>cWBNB</code> / <code>TwoSidedMarket</code>)</td>
              <td><strong>Time-bounded + Revocable anytime</strong> via <code>revokeDelegationForUserDecryption</code></td>
              <td>Zero (delegate key holds 0 funds; cannot transfer)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="viewer-grant-box" style={{ marginTop: "0.75rem" }}>
        <div className="testnet-connect-grid">
          <label className="field-inline">
            <span>Delegate / Compliance Auditor Address (Zero-Fund Key)</span>
            <input
              type="text"
              className="input mono"
              aria-label="Delegate auditor address"
              value={delegateInput}
              onChange={(e) => setDelegateInput(e.target.value)}
              placeholder="0x... zero-fund compliance delegate"
            />
          </label>
          <label className="field-inline">
            <span>Target Contract Scope</span>
            <select
              aria-label="Delegation target contract"
              className="input mono"
              value={targetContract}
              onChange={(e) => setTargetContract(e.target.value as Address)}
            >
              {TARGET_CONTRACTS.map((t) => (
                <option key={t.address} value={t.address}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field-inline">
            <span>Delegation Expiry TTL</span>
            <select
              aria-label="Delegation duration"
              className="input mono"
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
            >
              {DURATION_OPTIONS.map((opt) => (
                <option key={opt.seconds} value={opt.seconds}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="privacy-tip" style={{ marginTop: "0.5rem" }}>
          <strong>Zama ACL Scope &amp; Revocation Boundary:</strong> {activeTargetMeta.scopeNote} Revocation immediately
          blocks future KMS re-encryption requests on <code>BNB_ACL_HOST</code>, but cannot erase plaintexts a delegate
          already decrypted before revocation. Note: Zama Gateway (Chain 10901) logs decryption requester addresses;
          traders can isolate metadata by granting per-order <code>disclose(orderId, ephemeralViewer)</code> to a
          zero-fund viewing address.
        </p>

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center", marginTop: "0.6rem" }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void handleDelegate()}
          >
            Delegate User Decryption (BNB_ACL_HOST)
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => void handleRevoke()}
          >
            Revoke Delegation Immediately
          </button>
          <input
            type="text"
            className="input mono"
            style={{ maxWidth: "240px" }}
            aria-label="Delegator address for read-only check"
            value={delegatorQueryInput}
            onChange={(e) => setDelegatorQueryInput(e.target.value)}
            placeholder="Delegator 0x (defaults to wallet)"
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void handleCheckOnChainStatus()}
          >
            Query Live Expiration (Zero Wallet)
          </button>
        </div>

        {statusMsg && (
          <p className="inline-feedback mono" role="status" style={{ marginTop: "0.5rem" }}>
            {statusMsg}
          </p>
        )}

        {queriedExpiry && (
          <div className="decrypted-box mono" style={{ marginTop: "0.5rem" }}>
            <span>
              BNB_ACL_HOST.getUserDecryptionDelegationExpirationDate({shortenHash(queriedExpiry.delegator, 6, 4)},{" "}
              {shortenHash(queriedExpiry.delegate, 6, 4)}, {shortenHash(queriedExpiry.contract, 6, 4)}) ={" "}
              <strong>{queriedExpiry.expirationUnix}</strong>
            </span>
          </div>
        )}

        {liveProofSummary && (
          <div className="decrypted-box mono" style={{ marginTop: "0.6rem" }}>
            <div>
              <strong>Live Chain-97 Revocable Lifecycle Verified:</strong>{" "}
              <a
                href={`${explorer}/tx/${liveProofSummary.delegateTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                delegate tx ({shortenHash(liveProofSummary.delegateTx, 8, 6)}) ↗
              </a>{" "}
              (expiry={liveProofSummary.expirationAfterDelegate}) &rarr;{" "}
              <a
                href={`${explorer}/tx/${liveProofSummary.revokeTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="footer-link"
              >
                revoke tx ({shortenHash(liveProofSummary.revokeTx, 8, 6)}) ↗
              </a>{" "}
              (expiry={liveProofSummary.expirationAfterRevoke})
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
