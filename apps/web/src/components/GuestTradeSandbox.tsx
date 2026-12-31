import { useEffect, useMemo, useRef, useState } from "react";
import {
  createWalletClient,
  decodeEventLog,
  fallback,
  http,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import {
  CHAIN_97_ADDRESSES,
  CONFIDENTIAL_WBNB_ABI,
  PROTOCOL_CONSTANTS,
  TWO_SIDED_MARKET_ABI,
  USDC_MOCK_ABI,
} from "../contracts/abi";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
import {
  initializeBrowserZamaSdk,
  ZERO_HANDLE,
  type BrowserFheSession,
  type LiveFheSdkStatus,
} from "../lib/fheSdk";
import {
  buildLadderTicks,
  buildTicksFromOnChainPrices,
  formatLots,
  formatRawUsdc,
  formatUsdPrice,
  shortenHash,
} from "../lib/ladder";
import {
  buildSubmitOrderTx,
  getPublicTestnetClient,
  readLiveBatchFull,
  readLiveInfrastructureStatus,
  readLiveMarketState,
  readLiveOrderReceipt,
  type LiveInfrastructureStatus,
} from "../lib/wallet";

const GUEST_SESSION_KEY = "callbook-v6-guest-pk";
const SAMPLE_DISPOSABLE_TRADER: Address = "0x000000000000000000000000000000000000cA11";
const MIN_GAS_PRICE = 100_000_000n;

type GuestStepStatus = "idle" | "active" | "done" | "fallback" | "error";

interface GuestStep {
  id: string;
  label: string;
  status: GuestStepStatus;
  detail?: string;
}

interface GuestSettledResult {
  guestAddress: Address;
  batchId: number;
  orderId: number;
  side: "buy";
  lots: number;
  limitLevel: number;
  limitPriceUsd: number;
  clearingPriceUsd: number;
  fillLots: number;
  paymentRaw: number;
  refundRaw: number;
  savedPerBnbUsd: number;
  savedPct: number;
  encryptMs: number;
  decryptMs: number;
  faucetTx?: Hex;
  submitTx: Hex;
  publicHandles: {
    q: Hex;
    limit: Hex;
    fill: Hex;
    refund: Hex;
  };
  calldataBytes: number;
}

interface SampleFallbackResult {
  reason: string;
  side: "buy" | "sell";
  lots: number;
  limitLevel: number;
  limitPriceUsd: number;
  encryptedQuantity: Hex;
  encryptedLimit: Hex;
  inputProof: Hex;
  calldataBytes: number;
  encryptMs: number;
  previousCalldataBytes: number | null;
}

interface GuestTradeSandboxProps {
  fheSession: BrowserFheSession | null;
  liveFheSdkStatus: LiveFheSdkStatus;
  fhePreloaded: boolean;
  onEnsureFheSession: () => Promise<BrowserFheSession>;
  onJumpToCrackIt: () => void;
  onJumpToProofs: () => void;
  onLiveInfraLoaded?: (status: LiveInfrastructureStatus) => void;
}

function getOrCreateSessionGuestKey(): { privateKey: Hex; address: Address } {
  try {
    const existing = window.sessionStorage.getItem(GUEST_SESSION_KEY);
    if (existing && /^0x[0-9a-fA-F]{64}$/.test(existing)) {
      const acct = privateKeyToAccount(existing as Hex);
      return { privateKey: existing as Hex, address: acct.address };
    }
  } catch {
    // sessionStorage unavailable
  }
  const pk = generatePrivateKey();
  const acct = privateKeyToAccount(pk);
  try {
    window.sessionStorage.setItem(GUEST_SESSION_KEY, pk);
  } catch {
    // in-memory fallback
  }
  return { privateKey: pk, address: acct.address };
}

export function GuestTradeSandbox({
  fheSession,
  liveFheSdkStatus,
  fhePreloaded,
  onEnsureFheSession,
  onJumpToCrackIt,
  onJumpToProofs,
  onLiveInfraLoaded,
}: GuestTradeSandboxProps) {
  const proof = LIVE_CHAIN_97_PROOFS;
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const [infra, setInfra] = useState<LiveInfrastructureStatus | null>(null);
  const [infraLoading, setInfraLoading] = useState<boolean>(false);
  const [infraError, setInfraError] = useState<boolean>(false);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const [guestLotsInput, setGuestLotsInput] = useState<string>("75");
  const [guestLevel, setGuestLevel] = useState<number>(20);
  const [busy, setBusy] = useState<boolean>(false);
  const [steps, setSteps] = useState<GuestStep[]>([]);
  const [settledResult, setSettledResult] = useState<GuestSettledResult | null>(null);
  const [sampleFallback, setSampleFallback] = useState<SampleFallbackResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const guestSessionRef = useRef<BrowserFheSession | null>(null);

  // Auto-load live Chain-97 keeper, dynamic price ladder, and Demo MM operator status on entry
  useEffect(() => {
    const isTestEnv = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isTestEnv) return;
    let cancelled = false;
    setInfraLoading(true);
    setInfraError(false);
    void readLiveInfrastructureStatus({
      marketAddress: proof.marketAddress,
      keeperAddress: proof.demoParticipantsDisclosure.keeper,
      buyerAddresses: proof.demoParticipantsDisclosure.buyers.map((b) => b.address),
      sellerAddresses: proof.demoParticipantsDisclosure.sellers.map((s) => s.address),
      attesterAddress: CHAIN_97_ADDRESSES.CallbookComplianceAttester as Address,
    })
      .then((st) => {
        if (!cancelled) {
          setInfra(st);
          setInfraError(false);
          onLiveInfraLoaded?.(st);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInfraError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setInfraLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Tick batch countdown clock
  useEffect(() => {
    const isTestEnv = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isTestEnv) return;
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    return () => {
      guestSessionRef.current?.dispose();
    };
  }, []);

  const liveTicks = useMemo(() => {
    if (infra && infra.prices.length > 0) {
      return buildTicksFromOnChainPrices(infra.prices);
    }
    return buildLadderTicks(proof.latestLadderCenterUsd ?? 600, PROTOCOL_CONSTANTS.K);
  }, [infra, proof.latestLadderCenterUsd]);

  const parsedLots = Math.max(10, Math.min(Number.parseInt(guestLotsInput || "75", 10) || 75, 5000));
  const clampedLevel = Math.min(guestLevel, Math.max(0, liveTicks.length - 1));
  const selectedTick = liveTicks[clampedLevel] ?? liveTicks[Math.floor(liveTicks.length / 2)] ?? liveTicks[0];
  const centerPrice = infra?.centerPrice ?? proof.latestLadderCenterUsd ?? 600;
  const countdownSec = infra ? Math.max(0, infra.closeAt - nowSec) : null;

  const updateStep = (id: string, status: GuestStepStatus, detail?: string) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, status, detail } : s)));
  };

  const runLocalSampleEncryption = async (reason: string) => {
    let session = fheSession;
    if (!session) {
      session = await onEnsureFheSession();
    }
    const encrypted = await session.encryptOrder({
      marketAddress: proof.marketAddress,
      traderAddress: SAMPLE_DISPOSABLE_TRADER,
      lots: parsedLots,
      limitLevel: clampedLevel,
    });
    const encodedTx = buildSubmitOrderTx({
      marketAddress: proof.marketAddress,
      side: "buy",
      ladderId: infra?.ladderId ?? proof.batches[0].ladderId,
      maxBatchId: BigInt((infra?.currentBatch ?? 12) + 2),
      encryptedQuantity: encrypted.encryptedQuantity,
      encryptedLimit: encrypted.encryptedLimit,
      inputProof: encrypted.inputProof,
    });
    const calldataBytes = Math.max(0, (encodedTx.data.length - 2) / 2);
    setSampleFallback((prev) => ({
      reason,
      side: "buy",
      lots: parsedLots,
      limitLevel: clampedLevel,
      limitPriceUsd: selectedTick.price,
      encryptedQuantity: encrypted.encryptedQuantity,
      encryptedLimit: encrypted.encryptedLimit,
      inputProof: encrypted.inputProof,
      calldataBytes,
      encryptMs: encrypted.encryptMs,
      previousCalldataBytes: prev ? prev.calldataBytes : null,
    }));
    setStatusMessage(
      `Encrypted live in ${encrypted.encryptMs} ms (${calldataBytes}-byte sealed payload · local browser encryption, no tx broadcast).`
    );
  };

  const handleSampleEncryptOnly = async () => {
    setBusy(true);
    setStatusMessage("Running live browser encryption (zero wallet, zero tx)...");
    try {
      await runLocalSampleEncryption("Local browser FHE encryption preview (no wallet or gas needed).");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Browser encryption failed.");
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceRealSealedOrder = async () => {
    setBusy(true);
    setSettledResult(null);
    setSampleFallback(null);
    setStatusMessage(null);
    setSteps([
      { id: "wallet", label: "1. Create session-only guest wallet (stays in browser tab)", status: "active" },
      { id: "faucet", label: "2. Claim 0.002 tBNB gas from Chain-97 guest faucet", status: "idle" },
      { id: "shield", label: "3. Mint, shield test cUSDCMock & authorize exchange", status: "idle" },
      { id: "encrypt", label: "4. Seal order size & limit price in browser WASM", status: "idle" },
      { id: "settle", label: "5. Submit on BSC Testnet & clear with 24/7 dynamic MM + keeper", status: "idle" },
      { id: "decrypt", label: "6. Decrypt private receipt via 0-gas EIP-712 signature", status: "idle" },
    ]);

    try {
      // Step 1: Browser session wallet (key never leaves tab)
      const { privateKey, address: guestAddr } = getOrCreateSessionGuestKey();
      const guestAcct = privateKeyToAccount(privateKey);
      updateStep("wallet", "done", `Guest ${shortenHash(guestAddr, 6, 4)} (tab-local only)`);

      // Step 2: Claim gas from dedicated CF Worker faucet (gracefully falls back if rate-limited/unavailable)
      updateStep("faucet", "active", "Requesting 0.002 tBNB...");
      let faucetTx: Hex | undefined;
      try {
        const res = await fetch(`${CHAIN_97_ADDRESSES.GUEST_FAUCET_URL}/drip`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: guestAddr }),
          signal: AbortSignal.timeout(20_000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          alreadyFunded?: boolean;
          txHash?: Hex;
          message?: string;
          reason?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.message || data.reason || `Faucet HTTP ${res.status}`);
        }
        faucetTx = data.txHash;
        const pub = getPublicTestnetClient();
        if (faucetTx) {
          await pub.waitForTransactionReceipt({ hash: faucetTx, timeout: 60_000 });
        }
        updateStep(
          "faucet",
          "done",
          data.alreadyFunded ? "Guest wallet already funded" : `Funded (${shortenHash(faucetTx || "", 8, 6)})`
        );
      } catch (faucetErr) {
        const reason =
          faucetErr instanceof Error
            ? `Testnet gas faucet unavailable (${faucetErr.message}) — fell back to real local browser FHE encryption.`
            : "Testnet gas faucet unavailable — fell back to real local browser FHE encryption.";
        updateStep("faucet", "fallback", "Faucet paused/rate-limited -> running local encryption");
        await runLocalSampleEncryption(reason);
        setBusy(false);
        return;
      }

      // Step 3: Mint test USDC -> Approve -> Wrap -> SetOperator
      updateStep("shield", "active", "Preparing shielded test quote tokens...");
      const publicClient = getPublicTestnetClient();
      const transport = fallback([
        http(CHAIN_97_ADDRESSES.RPC_URL, { timeout: 15_000, retryCount: 1 }),
        http(CHAIN_97_ADDRESSES.FALLBACK_RPC_URL, { timeout: 15_000, retryCount: 1 }),
      ]);
      const walletClient = createWalletClient({ account: guestAcct, chain: bscTestnet, transport });
      let gasPrice = MIN_GAS_PRICE;
      try {
        const gp = await publicClient.getGasPrice();
        if (gp > MIN_GAS_PRICE) gasPrice = gp;
      } catch {
        // 0.1 gwei floor
      }

      const mintRaw = 10_000_000n; // 10 test USDC
      const hMint = await walletClient.writeContract({
        address: CHAIN_97_ADDRESSES.USDCMock as Address,
        abi: USDC_MOCK_ABI,
        functionName: "mint",
        args: [guestAddr, mintRaw],
        gasPrice,
      });
      await publicClient.waitForTransactionReceipt({ hash: hMint, timeout: 60_000 });

      const hApprove = await walletClient.writeContract({
        address: CHAIN_97_ADDRESSES.USDCMock as Address,
        abi: USDC_MOCK_ABI,
        functionName: "approve",
        args: [CHAIN_97_ADDRESSES.cUSDCMock as Address, mintRaw],
        gasPrice,
      });
      await publicClient.waitForTransactionReceipt({ hash: hApprove, timeout: 60_000 });

      const hWrap = await walletClient.writeContract({
        address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
        abi: CONFIDENTIAL_WBNB_ABI,
        functionName: "wrap",
        args: [guestAddr, mintRaw],
        gas: 3_000_000n,
        gasPrice,
      });
      await publicClient.waitForTransactionReceipt({ hash: hWrap, timeout: 60_000 });

      const opUntil = Math.floor(Date.now() / 1000) + 86_400;
      const hOp = await walletClient.writeContract({
        address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
        abi: CONFIDENTIAL_WBNB_ABI,
        functionName: "setOperator",
        args: [proof.marketAddress, opUntil],
        gasPrice,
      });
      await publicClient.waitForTransactionReceipt({ hash: hOp, timeout: 60_000 });
      updateStep("shield", "done", "10 test cUSDCMock shielded & operator approved");

      // Step 4: Initialize guest FHE SDK session & encrypt (q, L) in browser WASM
      updateStep("encrypt", "active", "Encrypting size & limit tick locally in Web Worker...");
      guestSessionRef.current?.dispose();
      const guestSdk = await initializeBrowserZamaSdk({ guestPrivateKey: privateKey });
      guestSessionRef.current = guestSdk;

      // Ensure live market snapshot has >= 22s left; roll if window already expired
      let liveSnap = await readLiveMarketState(proof.marketAddress);
      const blk = await publicClient.getBlock();
      if (liveSnap.state !== "OPEN" || BigInt(liveSnap.closeAt) <= blk.timestamp + 20n) {
        if (BigInt(liveSnap.closeAt) >= blk.timestamp) {
          const waitMs = Math.min(25_000, Number(BigInt(liveSnap.closeAt) - blk.timestamp + 2n) * 1000);
          updateStep("encrypt", "active", `Waiting ${Math.ceil(waitMs / 1000)}s for fresh 60s auction window...`);
          await new Promise((r) => setTimeout(r, waitMs));
        }
        try {
          const rTx = await walletClient.writeContract({
            address: proof.marketAddress,
            abi: TWO_SIDED_MARKET_ABI,
            functionName: "roll",
            gasPrice,
          });
          await publicClient.waitForTransactionReceipt({ hash: rTx, timeout: 60_000 });
        } catch {
          // Keeper or another user may have rolled concurrently
        }
        liveSnap = await readLiveMarketState(proof.marketAddress);
      }

      const activePrices = liveSnap.prices;
      const submitLevel = Math.min(clampedLevel, Math.max(0, activePrices.length - 1));
      const encrypted = await guestSdk.encryptOrder({
        marketAddress: proof.marketAddress,
        traderAddress: guestAddr,
        lots: parsedLots,
        limitLevel: submitLevel,
      });
      const builtTx = buildSubmitOrderTx({
        marketAddress: proof.marketAddress,
        side: "buy",
        ladderId: liveSnap.ladderId,
        maxBatchId: BigInt(liveSnap.currentBatch + 2),
        encryptedQuantity: encrypted.encryptedQuantity,
        encryptedLimit: encrypted.encryptedLimit,
        inputProof: encrypted.inputProof,
      });
      const calldataBytes = Math.max(0, (builtTx.data.length - 2) / 2);
      updateStep("encrypt", "done", `Sealed in ${encrypted.encryptMs} ms (${calldataBytes} B calldata)`);

      // Step 5: Broadcast real Chain-97 submitBuy & wait for 24/7 dynamic MM + keeper settlement
      updateStep("settle", "active", `Broadcasting sealed order into Batch #${liveSnap.currentBatch}...`);
      const submitHash = await walletClient.writeContract({
        address: proof.marketAddress,
        abi: TWO_SIDED_MARKET_ABI,
        functionName: "submitBuy",
        args: [
          liveSnap.ladderId,
          BigInt(liveSnap.currentBatch + 2),
          encrypted.encryptedQuantity,
          encrypted.encryptedLimit,
          encrypted.inputProof,
        ],
        value: PROTOCOL_CONSTANTS.ORDER_FEE_WEI,
        gas: 8_500_000n,
        gasPrice,
      });
      const submitRcpt = await publicClient.waitForTransactionReceipt({ hash: submitHash, timeout: 90_000 });
      if (submitRcpt.status !== "success") {
        throw new Error(`Order submission reverted (${submitHash})`);
      }

      let orderId = -1;
      let batchId = liveSnap.currentBatch;
      for (const log of submitRcpt.logs) {
        if (log.address.toLowerCase() !== proof.marketAddress.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({ abi: TWO_SIDED_MARKET_ABI, data: log.data, topics: log.topics });
          if (decoded.eventName === "Submitted") {
            const args = decoded.args as unknown as { id: bigint; batch: bigint };
            orderId = Number(args.id);
            batchId = Number(args.batch);
          }
        } catch {
          // ignore non-matching logs
        }
      }

      // Failsafe: if RPC omitted logs, locate guest's exact orderId backwards from nOrders
      if (orderId < 0) {
        const total = Number(
          await publicClient.readContract({
            address: proof.marketAddress,
            abi: TWO_SIDED_MARKET_ABI,
            functionName: "nOrders",
          })
        );
        for (let cand = total - 1; cand >= Math.max(0, total - 16); cand -= 1) {
          const candReceipt = await readLiveOrderReceipt(proof.marketAddress, BigInt(cand));
          if (candReceipt.owner.toLowerCase() === guestAddr.toLowerCase()) {
            orderId = cand;
            batchId = candReceipt.batch;
            break;
          }
        }
      }
      if (orderId < 0) {
        throw new Error(`Order submitted (${submitHash}) but orderId could not be resolved.`);
      }

      updateStep(
        "settle",
        "active",
        `Order #${orderId} live in Batch #${batchId} (${shortenHash(submitHash, 8, 6)}) — waiting for 60s close & autonomous keeper...`
      );

      // Poll until SETTLED + claimed (up to 4 minutes)
      const deadlineMs = Date.now() + 240_000;
      let settledClearingPrice = activePrices[submitLevel] ?? centerPrice;
      let receiptSnap = await readLiveOrderReceipt(proof.marketAddress, BigInt(orderId));
      while (Date.now() < deadlineMs) {
        const [batchFull, oSnap] = await Promise.all([
          readLiveBatchFull(proof.marketAddress, BigInt(batchId)),
          readLiveOrderReceipt(proof.marketAddress, BigInt(orderId)),
        ]);
        receiptSnap = oSnap;
        updateStep(
          "settle",
          "active",
          `Batch #${batchId}: ${batchFull.state} (${batchFull.bidCount} bids / ${batchFull.askCount} asks, phase ${batchFull.phase}/5${oSnap.claimed ? ", claimed" : ""})`
        );
        if (batchFull.state === "SETTLED" && oSnap.claimed) {
          settledClearingPrice = batchFull.prices[batchFull.result.k] ?? centerPrice;
          updateStep(
            "settle",
            "done",
            `Batch #${batchId} settled at ${formatUsdPrice(settledClearingPrice)} (Order #${orderId} claimed)`
          );
          break;
        }
        if (batchFull.state === "REFUNDING") {
          throw new Error(`Batch #${batchId} closed without quorum and refunded 100% of principal.`);
        }
        await new Promise((r) => setTimeout(r, 5_000));
      }
      if (!receiptSnap.claimed) {
        throw new Error(`Batch #${batchId} is still settling — inspect Order #${orderId} in Trading Desk shortly.`);
      }

      // Step 6: Auto EIP-712 userDecrypt with guest session key (brief settle delay for RPC ACL propagation)
      updateStep("decrypt", "active", "Signing 0-gas EIP-712 permit & decrypting your private fill...");
      await new Promise((r) => setTimeout(r, 3_000));
      const decRes = await guestSdk.userDecryptHandles(
        [
          { encryptedValue: receiptSnap.handles.fill, contractAddress: proof.marketAddress },
          { encryptedValue: receiptSnap.handles.payment, contractAddress: proof.marketAddress },
          { encryptedValue: receiptSnap.handles.refund, contractAddress: proof.marketAddress },
        ],
        {
          onProgress: (p) => updateStep("decrypt", "active", p.message),
        }
      );

      const fillLots = Number(decRes.values[receiptSnap.handles.fill] ?? 0n);
      const paymentRaw = Number(decRes.values[receiptSnap.handles.payment] ?? 0n);
      const refundRaw = Number(decRes.values[receiptSnap.handles.refund] ?? 0n);
      const limitPriceUsd = activePrices[submitLevel] ?? selectedTick.price;
      const savedPerBnbUsd = Math.max(0, limitPriceUsd - settledClearingPrice);
      const savedPct = limitPriceUsd > 0 ? Number(((savedPerBnbUsd / limitPriceUsd) * 100).toFixed(2)) : 0;

      updateStep("decrypt", "done", `Decrypted in ${decRes.decryptMs} ms — only your tab saw the plaintext`);
      setSettledResult({
        guestAddress: guestAddr,
        batchId,
        orderId,
        side: "buy",
        lots: parsedLots,
        limitLevel: submitLevel,
        limitPriceUsd,
        clearingPriceUsd: settledClearingPrice,
        fillLots,
        paymentRaw,
        refundRaw,
        savedPerBnbUsd,
        savedPct,
        encryptMs: encrypted.encryptMs,
        decryptMs: decRes.decryptMs,
        faucetTx,
        submitTx: submitHash,
        publicHandles: {
          q: receiptSnap.handles.q,
          limit: receiptSnap.handles.limit,
          fill: receiptSnap.handles.fill,
          refund: receiptSnap.handles.refund,
        },
        calldataBytes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Guest trade interrupted.";
      setStatusMessage(msg);
      setSteps((prev) =>
        prev.map((s) => (s.status === "active" ? { ...s, status: "error", detail: msg } : s))
      );
      // Offer immediate local encryption fallback so the user always gets live browser FHE verification
      try {
        await runLocalSampleEncryption(`Live Chain-97 step interrupted (${msg}) — ran local browser FHE encryption instead.`);
      } catch {
        // already surfaced statusMessage
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel product-hero v6-hero" aria-label="Callbook Exchange 1-Click Sealed Trading">
      <div className="hero-grid">
        <div className="hero-copy-col">
          <div className="hero-eyebrow mono">
            SEALED UNIFORM-PRICE BATCH EXCHANGE · BNB SMART CHAIN (CHAIN 97)
          </div>
          <h1 className="hero-title">Trade size without showing size. Try to break it.</h1>
          <p className="hero-lead">
            Submit large BNB Chain orders into continuous 60-second sealed batch auctions. Your order size, limit price,
            and resting book depth stay encrypted on-chain through matching — everyone fills at one uniform clearing
            price with zero rounding dust, while only you (or an auditor you authorize) can decrypt your receipt.
          </p>

          {/* Headline Value Metrics (Price Improvement + 3-Venue Leakage Contrast) */}
          <div className="hero-value-strip mono" aria-label="Measured execution outcomes">
            <div className="value-tile value-tile-highlight">
              <span className="muted-label">Verified Price Improvement</span>
              <strong className="text-bid">+$9/BNB (+1.47%)</strong>
              <span className="muted-inline">Live Chain-97 demo orders #5 &amp; #17</span>
            </div>
            <div className="value-tile">
              <span className="muted-label">Order-Flow Leakage (Offline Sim)</span>
              <div className="leak-contrast-mini">
                <span className="text-ask">AMM -182 bps</span>
                <span>·</span>
                <span className="text-gold">Plain Batch -95 bps</span>
                <span>·</span>
                <strong className="text-bid">Callbook 0 bps</strong>
              </div>
              <span className="muted-inline">Simulated 3-venue benchmark (not live chain telemetry)</span>
            </div>
            <div className="value-tile">
              <span className="muted-label">Live Dynamic Ladder Center</span>
              <strong className="text-gold">{formatUsdPrice(centerPrice)}</strong>
              <span className="muted-inline">
                {infra
                  ? `Batch #${infra.currentBatch} (${infra.state}${countdownSec !== null ? ` · ${countdownSec}s` : ""}) · anchor #${infra.latestSettled}`
                  : infraLoading
                    ? "Loading Chain-97 ladder..."
                    : "32 ticks · 0.5% spacing · oracle-free"}
              </span>
            </div>
          </div>

          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void handlePlaceRealSealedOrder()}
            >
              {busy ? "Running Sealed Chain-97 Trade..." : "Place a Real Sealed Order (No Wallet)"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void handleSampleEncryptOnly()}
            >
              Encrypt Sample Only (0 tx, local WASM)
            </button>
            <button type="button" className="btn btn-secondary" onClick={onJumpToCrackIt}>
              Crack This Order &rarr;
            </button>
          </div>

          {/* Live Chain-97 Infrastructure Strip (auto-loaded via pure RPC on mount) */}
          <div className="infra-strip mono" aria-label="Live Chain 97 infrastructure telemetry">
            <span>
              <i className={infra ? "dot dot-bid" : "dot dot-gold"} aria-hidden="true" /> Keeper:{" "}
              <strong>
                {infra ? `${infra.keeperTbnb} tBNB` : infraLoading ? "Checking Chain 97..." : infraError ? "Unavailable (RPC)" : "Pending RPC"}
              </strong>
            </span>
            <span>·</span>
            <span>
              Dynamic MM Operators:{" "}
              <strong>
                {infra
                  ? `${infra.demoOperatorsActive}/${infra.demoOperatorsTotal} ACTIVE`
                  : infraLoading
                    ? "Checking..."
                    : infraError
                      ? "Unavailable (RPC)"
                      : "Pending RPC"}
              </strong>
            </span>
            <span>·</span>
            <span>
              On-Chain Orders:{" "}
              <strong>
                {infra
                  ? `${infra.totalOrders} (${infra.demoOrders} demo-MM + ${infra.externalOrders} separate/guest)`
                  : infraError
                    ? "Unavailable (RPC)"
                    : `${proof.totalDisclosedDemoOrders + (proof.separateTestOrdersCount ?? 1)} recorded`}
              </strong>
            </span>
            <span>·</span>
            <span>
              FHE Worker:{" "}
              <strong>
                {liveFheSdkStatus === "ready"
                  ? fhePreloaded
                    ? `Ready (${fheSession?.initMs ?? 0}ms)`
                    : `Active (${fheSession?.initMs ?? 0}ms)`
                  : liveFheSdkStatus === "loading"
                    ? "Warming..."
                    : "On-demand"}
              </strong>
            </span>
            <span>·</span>
            <button type="button" className="link-inline-btn mono" onClick={onJumpToProofs}>
              Inspect 8-Probe ACL &amp; Proofs ↗
            </button>
          </div>
        </div>

        {/* Interactive 1-Click Guest Trade Card */}
        <div className="sample-encrypt-card" aria-label="1-Click Guest Sealed Order Sandbox">
          <div className="sample-card-head">
            <div>
              <div className="sample-card-title">1-Click Live BSC Testnet Trade (No MetaMask)</div>
              <div className="muted-inline">
                Creates a tab-local test wallet, claims test gas from our Chain-97 faucet, encrypts locally in browser
                WASM, settles against our dynamic CSPRNG demo MM, and decrypts your fill.
              </div>
            </div>
            <span className="badge badge-bid">LIVE CHAIN 97</span>
          </div>

          <div className="sample-controls">
            <div className="sample-inputs-row">
              <label className="field-inline">
                <span>Order Quantity (lots · 1 lot = 10⁻⁶ BNB)</span>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  step={5}
                  className="input mono"
                  aria-label="Guest order quantity in lots"
                  value={guestLotsInput}
                  onChange={(e) => setGuestLotsInput(e.target.value)}
                />
              </label>
              <label className="field-inline">
                <span>Sealed Limit Price (from live Chain-97 ladder)</span>
                <select
                  className="input mono"
                  aria-label="Guest order limit price"
                  value={clampedLevel}
                  onChange={(e) => setGuestLevel(Number(e.target.value))}
                >
                  {liveTicks.map((t) => (
                    <option key={t.level} value={t.level}>
                      Tick #{String(t.level).padStart(2, "0")} · {formatUsdPrice(t.price)} (
                      {t.offsetBps >= 0 ? "+" : ""}
                      {t.offsetBps} bps)
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="quick-chips">
              {[50, 75, 150, 300].map((qty) => (
                <button
                  key={qty}
                  type="button"
                  className={parsedLots === qty ? "chip-btn active mono" : "chip-btn mono"}
                  onClick={() => setGuestLotsInput(String(qty))}
                >
                  {qty} lots
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={busy}
              onClick={() => void handlePlaceRealSealedOrder()}
            >
              {busy
                ? "Executing Live Sealed Trade on Chain 97..."
                : `Place a Real Sealed Order (${formatLots(parsedLots)} lots · max ${formatUsdPrice(selectedTick.price)})`}
            </button>
          </div>

          <p className="privacy-tip" style={{ margin: "0.45rem 0 0" }}>
            Testnet disclosure: uses Chain 97 test assets, a browser-tab ephemeral wallet, and self-operated CSPRNG demo
            counterparties (unaudited testnet software).
          </p>

          {steps.length > 0 && (
            <ol className="guest-stepper mono" aria-label="Live guest trade progress">
              {steps.map((st) => (
                <li key={st.id} className={`guest-step step-${st.status}`}>
                  <span className="step-dot" aria-hidden="true" />
                  <div>
                    <div className="step-label">{st.label}</div>
                    {st.detail && <div className="step-detail">{st.detail}</div>}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {statusMessage && (
            <p className="inline-feedback mono" role="status">
              {statusMessage}
            </p>
          )}

          {/* Side-by-Side Settled Result: Your Private Receipt vs Public Ciphertexts */}
          {settledResult && (
            <div className="guest-outcome-grid mono" aria-label="Settled guest trade comparison">
              <div className="outcome-card outcome-private">
                <div className="outcome-head">
                  <strong>Your Decrypted Receipt (Private)</strong>
                  <span className="badge badge-bid">SETTLED</span>
                </div>
                <div className="outcome-big-row">
                  <div>
                    <span className="muted-label">Your Limit</span>
                    <strong>{formatUsdPrice(settledResult.limitPriceUsd)}</strong>
                  </div>
                  <div>
                    <span className="muted-label">Clearing Price</span>
                    <strong className="text-gold">{formatUsdPrice(settledResult.clearingPriceUsd)}</strong>
                  </div>
                  <div>
                    <span className="muted-label">You Saved</span>
                    <strong className="text-bid">
                      +${settledResult.savedPerBnbUsd}/BNB ({settledResult.savedPct}%)
                    </strong>
                  </div>
                </div>
                <div className="muted-inline">
                  Fill: {formatLots(settledResult.fillLots)} / {formatLots(settledResult.lots)} lots · Paid{" "}
                  {formatRawUsdc(settledResult.paymentRaw)} · Refunded {formatRawUsdc(settledResult.refundRaw)}
                </div>
                <div className="address-chips" style={{ marginTop: "0.4rem" }}>
                  <a
                    href={`${explorer}/tx/${settledResult.submitTx}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="footer-link"
                  >
                    Order #{settledResult.orderId} tx ↗
                  </a>
                  {settledResult.faucetTx && (
                    <a
                      href={`${explorer}/tx/${settledResult.faucetTx}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="footer-link"
                    >
                      Faucet tx ↗
                    </a>
                  )}
                </div>
              </div>

              <div className="outcome-card outcome-public">
                <div className="outcome-head">
                  <strong>What Everyone Else Sees (BscScan)</strong>
                  <span className="badge badge-neutral">{settledResult.calldataBytes} B SEALED</span>
                </div>
                <div className="sample-handle-grid">
                  <div>
                    <span className="muted-label">Encrypted Size Handle</span>
                    <code>{shortenHash(settledResult.publicHandles.q, 14, 10)}</code>
                  </div>
                  <div>
                    <span className="muted-label">Encrypted Limit Handle</span>
                    <code>{shortenHash(settledResult.publicHandles.limit, 14, 10)}</code>
                  </div>
                  <div>
                    <span className="muted-label">Encrypted Fill Handle</span>
                    <code>
                      {settledResult.publicHandles.fill === ZERO_HANDLE
                        ? "0x0000...0000 (unclaimed)"
                        : shortenHash(settledResult.publicHandles.fill, 14, 10)}
                    </code>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Local Sample Encryption Fallback / Preview Result */}
          {sampleFallback && !settledResult && (
            <div className="sample-encrypt-result mono" aria-label="Encrypted sample order output">
              <div className="muted-inline" style={{ marginBottom: "0.45rem" }}>
                {sampleFallback.reason}
              </div>
              <div className="sample-metrics-row">
                <div>
                  <span className="muted-label">Encrypt Time</span>
                  <strong>{sampleFallback.encryptMs} ms</strong>
                </div>
                <div>
                  <span className="muted-label">Encoded Calldata</span>
                  <strong>
                    {sampleFallback.calldataBytes} B
                    {sampleFallback.previousCalldataBytes === sampleFallback.calldataBytes ? " (0 B delta)" : ""}
                  </strong>
                </div>
                <div>
                  <span className="muted-label">Limit Sealed</span>
                  <strong>{formatUsdPrice(sampleFallback.limitPriceUsd)}</strong>
                </div>
              </div>
              <div className="sample-handle-grid">
                <div>
                  <span className="muted-label">Encrypted Size ({formatLots(sampleFallback.lots)} lots)</span>
                  <code>{shortenHash(sampleFallback.encryptedQuantity, 14, 10)}</code>
                </div>
                <div>
                  <span className="muted-label">Encrypted Limit (Tick #{sampleFallback.limitLevel})</span>
                  <code>{shortenHash(sampleFallback.encryptedLimit, 14, 10)}</code>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
