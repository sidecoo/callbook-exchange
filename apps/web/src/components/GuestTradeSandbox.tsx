import { useEffect, useId, useMemo, useRef, useState } from "react";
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
  CHAIN_97_RPC_ROTATION,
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
  formatBnbFromLots,
  formatLots,
  formatRawUsdc,
  formatUsdPrice,
  shortenHash,
} from "../lib/ladder";
import { buildQrSvgData } from "../lib/qrSvg";
import {
  buildSubmitOrderTx,
  getPublicTestnetClient,
  readLiveBatchFull,
  readLiveInfrastructureStatus,
  readLiveMarketState,
  readLiveOrderReceipt,
  runLiveSingleOrderBreakInProbe,
  type LiveInfrastructureStatus,
  type SingleOrderBreakInResult,
} from "../lib/wallet";

const GUEST_SESSION_KEY = "callbook-v6-guest-pk";
const SAMPLE_DISPOSABLE_TRADER: Address = "0x000000000000000000000000000000000000cA11";
const MIN_GAS_PRICE = 100_000_000n;
const MAX_GUEST_BUY_LOTS = 5000;
const MAX_GUEST_SELL_LOTS = 500; // <= 0.0005 tBNB wrap cost so single 0.002 tBNB drip covers wrap + fee + gas

type GuestStepStatus = "idle" | "active" | "done" | "fallback" | "error";

interface GuestStep {
  id: string;
  label: string;
  status: GuestStepStatus;
  detail?: string;
}

interface SubmittedGuestOrderRef {
  orderId: number;
  batchId: number;
  side: "buy" | "sell";
  submitTx: Hex;
  handles: {
    q: Hex;
    limit: Hex;
    escrow: Hex;
    fill: Hex;
  };
}

interface GuestSettledResult {
  guestAddress: Address;
  batchId: number;
  orderId: number;
  side: "buy" | "sell";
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
    escrow: Hex;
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
  onOpenTechDrawer?: () => void;
  onSwitchToReplay?: () => void;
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

function legacyCopyText(text: string): boolean {
  try {
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try {
      return document.execCommand("copy");
    } finally {
      field.remove();
    }
  } catch {
    return false;
  }
}

function parseInviteQueryParams(): { batchId: number | null; side: "buy" | "sell" | null; lots: number | null } {
  if (typeof window === "undefined") return { batchId: null, side: null, lots: null };
  try {
    const params = new URLSearchParams(window.location.search);
    const rawBatch = params.get("batch");
    const rawSide = params.get("side")?.toLowerCase();
    const rawLots = params.get("lots");
    const batchId = rawBatch && /^\d+$/.test(rawBatch) ? Number(rawBatch) : null;
    const side = rawSide === "buy" || rawSide === "sell" ? rawSide : null;
    const lots = rawLots && /^\d+$/.test(rawLots) ? Number(rawLots) : null;
    return { batchId, side, lots };
  } catch {
    return { batchId: null, side: null, lots: null };
  }
}

export function GuestTradeSandbox({
  fheSession,
  liveFheSdkStatus,
  fhePreloaded,
  onEnsureFheSession,
  onJumpToCrackIt,
  onJumpToProofs,
  onOpenTechDrawer,
  onSwitchToReplay,
  onLiveInfraLoaded,
}: GuestTradeSandboxProps) {
  const proof = LIVE_CHAIN_97_PROOFS;
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const inviteQuery = useMemo(() => parseInviteQueryParams(), []);
  const inviteInputId = useId();

  const [infra, setInfra] = useState<LiveInfrastructureStatus | null>(null);
  const [infraLoading, setInfraLoading] = useState<boolean>(false);
  const [infraError, setInfraError] = useState<boolean>(false);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const [guestSide, setGuestSide] = useState<"buy" | "sell">(inviteQuery.side ?? "buy");
  const [guestLotsInput, setGuestLotsInput] = useState<string>(
    inviteQuery.lots ? String(Math.max(10, Math.min(inviteQuery.lots, inviteQuery.side === "sell" ? MAX_GUEST_SELL_LOTS : MAX_GUEST_BUY_LOTS))) : "75"
  );
  const [guestLevel, setGuestLevel] = useState<number>(inviteQuery.side === "sell" ? 15 : 20);
  const [hasCustomGuestLevel, setHasCustomGuestLevel] = useState<boolean>(false);

  const [busy, setBusy] = useState<boolean>(false);
  const [steps, setSteps] = useState<GuestStep[]>([]);
  const [submittedOrderRef, setSubmittedOrderRef] = useState<SubmittedGuestOrderRef | null>(null);
  const [settledResult, setSettledResult] = useState<GuestSettledResult | null>(null);
  const [sampleFallback, setSampleFallback] = useState<SampleFallbackResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Break-In 2.0 on the guest's own live submitted order
  const [ownBreakInBusy, setOwnBreakInBusy] = useState<boolean>(false);
  const [ownBreakInResult, setOwnBreakInResult] = useState<SingleOrderBreakInResult | null>(null);
  const [ownBreakInError, setOwnBreakInError] = useState<string | null>(null);

  // Shareable batch invite link + offline SVG QR
  const [showInvitePanel, setShowInvitePanel] = useState<boolean>(Boolean(inviteQuery.batchId));
  const [inviteCopyState, setInviteCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [inviteCopyAnnouncement, setInviteCopyAnnouncement] = useState<string>("");
  const lastCopyMsgRef = useRef<string>("");
  const copyTimerRef = useRef<number | null>(null);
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const liveTicks = useMemo(() => {
    if (infra && infra.prices.length > 0) {
      return buildTicksFromOnChainPrices(infra.prices);
    }
    return buildLadderTicks(proof.latestLadderCenterUsd ?? 600, PROTOCOL_CONSTANTS.K);
  }, [infra, proof.latestLadderCenterUsd]);

  const maxLotsForSide = guestSide === "sell" ? MAX_GUEST_SELL_LOTS : MAX_GUEST_BUY_LOTS;
  const parsedLots = Math.max(10, Math.min(Number.parseInt(guestLotsInput || "75", 10) || 75, maxLotsForSide));
  const clampedLevel = Math.min(guestLevel, Math.max(0, liveTicks.length - 1));
  const selectedTick = liveTicks[clampedLevel] ?? liveTicks[Math.floor(liveTicks.length / 2)] ?? liveTicks[0];
  const centerPrice = infra?.centerPrice ?? proof.latestLadderCenterUsd ?? 600;
  const countdownSec = infra ? Math.max(0, infra.closeAt - nowSec) : null;

  const targetInviteBatch = settledResult?.batchId ?? submittedOrderRef?.batchId ?? infra?.currentBatch ?? 31;
  const suggestedCounterpartySide: "buy" | "sell" = guestSide === "buy" ? "sell" : "buy";
  const inviteUrl = useMemo(() => {
    const origin =
      typeof window !== "undefined" && /^https?:\/\//i.test(window.location.origin) && !window.location.origin.includes("localhost:0")
        ? window.location.origin
        : "https://callbook.sidecoo.com";
    return `${origin}/?batch=${targetInviteBatch}&side=${suggestedCounterpartySide}&lots=${parsedLots}&invite=1`;
  }, [targetInviteBatch, suggestedCounterpartySide, parsedLots]);

  const qrSvg = useMemo(() => buildQrSvgData(inviteUrl), [inviteUrl]);

  const handleGuestSideToggle = (nextSide: "buy" | "sell") => {
    setGuestSide(nextSide);
    if (!hasCustomGuestLevel) {
      const aligned = nextSide === "sell" ? 15 : 20;
      setGuestLevel(Math.min(aligned, Math.max(0, liveTicks.length - 1)));
    }
    if (nextSide === "sell") {
      const num = Number.parseInt(guestLotsInput || "75", 10) || 75;
      if (num > MAX_GUEST_SELL_LOTS) {
        setGuestLotsInput(String(MAX_GUEST_SELL_LOTS));
      }
    }
  };

  const handleCopyInviteLink = async () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(inviteUrl);
        ok = true;
      } else {
        ok = legacyCopyText(inviteUrl);
      }
    } catch {
      ok = legacyCopyText(inviteUrl);
    }

    let msg = ok ? "Copied" : "Copy failed";
    if (msg === lastCopyMsgRef.current) {
      msg += "\u00A0"; // VoiceOver duplicate-announcement guard
    }
    lastCopyMsgRef.current = msg;
    setInviteCopyState(ok ? "copied" : "failed");
    setInviteCopyAnnouncement(msg);
    copyTimerRef.current = window.setTimeout(() => {
      setInviteCopyState("idle");
      setInviteCopyAnnouncement("");
      copyTimerRef.current = null;
    }, 2200);
  };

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
      side: guestSide,
      ladderId: infra?.ladderId ?? proof.batches[0].ladderId,
      maxBatchId: BigInt((infra?.currentBatch ?? 12) + 2),
      encryptedQuantity: encrypted.encryptedQuantity,
      encryptedLimit: encrypted.encryptedLimit,
      inputProof: encrypted.inputProof,
    });
    const calldataBytes = Math.max(0, (encodedTx.data.length - 2) / 2);
    setSampleFallback((prev) => ({
      reason,
      side: guestSide,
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
      `Encrypted ${guestSide.toUpperCase()} live in ${encrypted.encryptMs} ms (${calldataBytes}-byte sealed payload · local browser encryption, no tx broadcast).`
    );
  };

  const handleSampleEncryptOnly = async () => {
    setBusy(true);
    setStatusMessage(`Running live browser ${guestSide.toUpperCase()} encryption (zero wallet, zero tx)...`);
    try {
      await runLocalSampleEncryption(`Local browser FHE ${guestSide.toUpperCase()} encryption preview (no wallet or gas needed).`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Browser encryption failed.";
      setStatusMessage(
        `Degraded: Zama Testnet FHE key/relayer setup unavailable (${detail}). No ciphertext was fabricated — retry or switch to Recorded 24-Batch Replay.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleBreakIntoOwnOrder = async (target: SubmittedGuestOrderRef) => {
    setOwnBreakInBusy(true);
    setOwnBreakInError(null);
    try {
      const thirdHandle =
        target.handles.fill !== ZERO_HANDLE
          ? { field: "fill" as const, label: "Encrypted Fill (euint64)", handle: target.handles.fill }
          : { field: "escrow" as const, label: "Encrypted Escrow (euint64)", handle: target.handles.escrow };
      const res = await runLiveSingleOrderBreakInProbe({
        orderId: target.orderId,
        marketAddress: proof.marketAddress,
        handles: [
          { field: "q", label: "Encrypted Size q (euint64)", handle: target.handles.q },
          { field: "limit", label: "Encrypted Limit (euint8)", handle: target.handles.limit },
          thirdHandle,
        ],
        relayerUrl: proof.relayerUrl,
      });
      setOwnBreakInResult(res);
    } catch (err) {
      setOwnBreakInError(
        err instanceof Error ? err.message : "Could not reach Chain-97 ACL or Zama Relayer v2 for break-in probe."
      );
    } finally {
      setOwnBreakInBusy(false);
    }
  };

  const handlePlaceRealSealedOrder = async () => {
    const activeSide = guestSide;
    setBusy(true);
    setSubmittedOrderRef(null);
    setSettledResult(null);
    setSampleFallback(null);
    setOwnBreakInResult(null);
    setOwnBreakInError(null);
    setStatusMessage(null);
    setSteps([
      { id: "wallet", label: "1. Create session-only guest wallet (stays in browser tab)", status: "active" },
      { id: "faucet", label: "2. Claim 0.002 tBNB gas from Chain-97 guest faucet", status: "idle" },
      {
        id: "shield",
        label:
          activeSide === "buy"
            ? "3. Mint, shield test cUSDCMock & authorize exchange"
            : `3. Wrap ${formatBnbFromLots(parsedLots)} into ConfidentialWBNB (depositAndWrap) & authorize`,
        status: "idle",
      },
      { id: "encrypt", label: `4. Seal ${activeSide.toUpperCase()} size & limit price in browser WASM`, status: "idle" },
      {
        id: "settle",
        label: `5. Submit ${activeSide === "buy" ? "submitBuy" : "submitSell"} on Chain 97 & clear with dynamic MM + keeper`,
        status: "idle",
      },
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
            ? `Chain-97 guest gas faucet unreachable or rate-limited (${faucetErr.message}) — fell back to local browser FHE encryption (0 tx broadcast).`
            : "Chain-97 guest gas faucet unreachable or rate-limited — fell back to local browser FHE encryption (0 tx broadcast).";
        updateStep("faucet", "fallback", "Faucet unavailable -> running local WASM encryption (0 tx)");
        try {
          await runLocalSampleEncryption(reason);
        } catch (encErr) {
          const encDetail = encErr instanceof Error ? encErr.message : "FHE key server unreachable.";
          setStatusMessage(
            `${reason} Local WASM FHE init also could not reach Zama Testnet keys (${encDetail}) — switch to Recorded 24-Batch Replay for offline verification.`
          );
        }
        setBusy(false);
        return;
      }

      // Step 3: Prepare shielded collateral (Buy: cUSDCMock | Sell: ConfidentialWBNB depositAndWrap)
      const publicClient = getPublicTestnetClient();
      const transport = fallback(
        CHAIN_97_RPC_ROTATION.map((u) => http(u, { timeout: 15_000, retryCount: 1 }))
      );
      const walletClient = createWalletClient({ account: guestAcct, chain: bscTestnet, transport });
      let gasPrice = MIN_GAS_PRICE;
      try {
        const gp = await publicClient.getGasPrice();
        if (gp > MIN_GAS_PRICE) gasPrice = gp;
      } catch {
        // 0.1 gwei floor
      }

      const opUntil = Math.floor(Date.now() / 1000) + 86_400;
      if (activeSide === "buy") {
        updateStep("shield", "active", "Preparing shielded test cUSDCMock quote tokens...");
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

        const hOp = await walletClient.writeContract({
          address: CHAIN_97_ADDRESSES.cUSDCMock as Address,
          abi: CONFIDENTIAL_WBNB_ABI,
          functionName: "setOperator",
          args: [proof.marketAddress, opUntil],
          gasPrice,
        });
        await publicClient.waitForTransactionReceipt({ hash: hOp, timeout: 60_000 });
        updateStep("shield", "done", "10 test cUSDCMock shielded & operator approved");
      } else {
        const wrapWei = BigInt(parsedLots) * PROTOCOL_CONSTANTS.CWBNB_RATE;
        updateStep("shield", "active", `Calling ConfidentialWBNB.depositAndWrap(${formatBnbFromLots(parsedLots)})...`);
        const hDep = await walletClient.writeContract({
          address: CHAIN_97_ADDRESSES.ConfidentialWBNB as Address,
          abi: CONFIDENTIAL_WBNB_ABI,
          functionName: "depositAndWrap",
          args: [guestAddr],
          value: wrapWei,
          gas: 650_000n,
          gasPrice,
        });
        await publicClient.waitForTransactionReceipt({ hash: hDep, timeout: 60_000 });

        const hOp = await walletClient.writeContract({
          address: CHAIN_97_ADDRESSES.ConfidentialWBNB as Address,
          abi: CONFIDENTIAL_WBNB_ABI,
          functionName: "setOperator",
          args: [proof.marketAddress, opUntil],
          gasPrice,
        });
        await publicClient.waitForTransactionReceipt({ hash: hOp, timeout: 60_000 });
        updateStep("shield", "done", `${formatLots(parsedLots)} lots cWBNB wrapped & operator approved`);
      }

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
        side: activeSide,
        ladderId: liveSnap.ladderId,
        maxBatchId: BigInt(liveSnap.currentBatch + 2),
        encryptedQuantity: encrypted.encryptedQuantity,
        encryptedLimit: encrypted.encryptedLimit,
        inputProof: encrypted.inputProof,
      });
      const calldataBytes = Math.max(0, (builtTx.data.length - 2) / 2);
      updateStep("encrypt", "done", `Sealed in ${encrypted.encryptMs} ms (${calldataBytes} B calldata)`);

      // Step 5: Broadcast real Chain-97 submitBuy / submitSell & wait for dynamic MM + keeper settlement
      const submitFn = activeSide === "buy" ? "submitBuy" : "submitSell";
      updateStep("settle", "active", `Broadcasting sealed ${submitFn} into Batch #${liveSnap.currentBatch}...`);
      const submitHash = await walletClient.writeContract({
        address: proof.marketAddress,
        abi: TWO_SIDED_MARKET_ABI,
        functionName: submitFn,
        args: [
          liveSnap.ladderId,
          BigInt(liveSnap.currentBatch + 2),
          encrypted.encryptedQuantity,
          encrypted.encryptedLimit,
          encrypted.inputProof,
        ],
        value: PROTOCOL_CONSTANTS.ORDER_FEE_WEI,
        gas: activeSide === "buy" ? 8_500_000n : 6_800_000n,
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

      let receiptSnap = await readLiveOrderReceipt(proof.marketAddress, BigInt(orderId));
      setSubmittedOrderRef({
        orderId,
        batchId,
        side: activeSide,
        submitTx: submitHash,
        handles: {
          q: receiptSnap.handles.q,
          limit: receiptSnap.handles.limit,
          escrow: receiptSnap.handles.escrow,
          fill: receiptSnap.handles.fill,
        },
      });

      updateStep(
        "settle",
        "active",
        `Order #${orderId} (${activeSide.toUpperCase()}) live in Batch #${batchId} (${shortenHash(submitHash, 8, 6)}) — waiting for 60s close & keeper...`
      );

      // Poll until SETTLED + claimed (up to 4 minutes)
      const deadlineMs = Date.now() + 240_000;
      let settledClearingPrice = activePrices[submitLevel] ?? centerPrice;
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

      setSubmittedOrderRef({
        orderId,
        batchId,
        side: activeSide,
        submitTx: submitHash,
        handles: {
          q: receiptSnap.handles.q,
          limit: receiptSnap.handles.limit,
          escrow: receiptSnap.handles.escrow,
          fill: receiptSnap.handles.fill,
        },
      });

      // Step 6: Auto EIP-712 userDecrypt with guest session key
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
      const savedPerBnbUsd =
        activeSide === "buy"
          ? Math.max(0, limitPriceUsd - settledClearingPrice)
          : Math.max(0, settledClearingPrice - limitPriceUsd);
      const savedPct = limitPriceUsd > 0 ? Number(((savedPerBnbUsd / limitPriceUsd) * 100).toFixed(2)) : 0;

      updateStep("decrypt", "done", `Decrypted in ${decRes.decryptMs} ms — only your tab saw the plaintext`);
      setSettledResult({
        guestAddress: guestAddr,
        batchId,
        orderId,
        side: activeSide,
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
          escrow: receiptSnap.handles.escrow,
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
      {inviteQuery.batchId !== null && (
        <div className="invite-arrival-banner mono" role="status">
          <strong>Batch Invite Active:</strong> Joining live Chain-97 Batch #{inviteQuery.batchId} as{" "}
          <span className={guestSide === "buy" ? "text-bid" : "text-ask"}>{guestSide.toUpperCase()}</span>{" "}
          ({formatLots(parsedLots)} lots). Your order clears in the same 60s sealed uniform-price auction.
        </div>
      )}

      <div className="hero-grid">
        <div className="hero-copy-col">
          <div className="hero-eyebrow mono">
            WALLET-FREE SEALED BIDDING (TRY IN 30S) · 60S BATCH AUCTIONS · ZAMA FHEVM
          </div>
          <h1 className="hero-title">Trade size without showing size. Try to break it.</h1>
          <p className="hero-lead">
            Seal order size and limit price in browser WASM and clear at one uniform price with zero dust — try
            wallet-free sealed bidding in 30 seconds while only you (or an authorized verifier) can decrypt your fill.
          </p>

          <p className="hero-scope-strip mono">
            <strong>Network Scope:</strong> Deployed and verified on BSC Mainnet (Chain 56, 4/4 Sourcify + live{" "}
            <code>euint64</code> wrap); interactive sealed-order trading runs on BSC Testnet (Chain 97).
          </p>

          {/* Above-the-Fold Break-In 2.0 ACL Audit + Live Improvement + Modeled Benchmark Strip */}
          <div className="hero-value-strip mono" aria-label="Verified cryptographic probe and execution outcomes">
            <div className="value-tile value-tile-breakin">
              <span className="muted-label">Break-In 2.0 ACL Audit (95 Live Orders)</span>
              <strong className="text-ask">888 unauthorized ciphertext read attempts rejected by ACL</strong>
              <span className="muted-inline">
                <span>888 sealed values · 0 opened</span> ·{" "}
                <span className="text-bid">78/78 public control fields verified</span>
              </span>
            </div>
            <div className="value-tile value-tile-highlight">
              <span className="muted-label">Verified Live Price Improvement</span>
              <strong className="text-bid">+$9/BNB (+1.47%)</strong>
              <span className="muted-inline">Live Chain-97 demo orders #5 &amp; #17 · anchor {formatUsdPrice(centerPrice)}</span>
            </div>
            <div className="value-tile">
              <span className="muted-label">Modeled Benchmark (Simulated, Not Live Trades)</span>
              <div className="leak-contrast-mini">
                <span className="text-ask">AMM -182 bps</span>
                <span>·</span>
                <span className="text-gold">Plain Batch -95 bps</span>
                <span>·</span>
                <strong className="text-bid">Callbook 0 bps</strong>
              </div>
              <span className="muted-inline">Modeled 3-venue simulation (Order-Watching Lab)</span>
            </div>
          </div>

          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void handlePlaceRealSealedOrder()}
            >
              {busy
                ? "Running Sealed Chain-97 Trade..."
                : `Place a Real Sealed ${guestSide === "buy" ? "Buy" : "Sell"} (No Wallet · 30s)`}
            </button>
            <a href="#break-in-probe" className="btn btn-danger">
              Break-In 2.0 Probe (888 Rejected by ACL) &darr;
            </a>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void handleSampleEncryptOnly()}
            >
              Encrypt Sample Only (0 tx)
            </button>
            <button type="button" className="btn btn-secondary" onClick={onJumpToCrackIt}>
              Crack It &rarr;
            </button>
          </div>

          {infraError && (
            <div className="degraded-notice mono" role="status">
              <strong>Chain-97 RPC Unreachable (Degraded View):</strong> Showing verified snapshot ladder prices. You
              can still run local browser WASM encryption (0 tx) or inspect offline proofs.
              {onSwitchToReplay && (
                <>
                  {" "}
                  <button type="button" className="link-inline-btn mono" onClick={onSwitchToReplay}>
                    Switch to Recorded 24-Batch Replay
                  </button>
                </>
              )}
            </div>
          )}

          {/* Live Chain-97 Infrastructure Strip (Multicall3 batched + short cache) */}
          <div className="infra-strip mono" aria-label="Live Chain 97 infrastructure telemetry">
            <span>
              <i className={infra ? "dot dot-bid" : "dot dot-gold"} aria-hidden="true" /> Batch:{" "}
              <strong>
                {infra
                  ? `#${infra.currentBatch} (${infra.state}${countdownSec !== null ? ` · ${countdownSec}s` : ""})`
                  : infraLoading
                    ? "Syncing..."
                    : "Chain 97"}
              </strong>
            </span>
            <span>·</span>
            <span>
              Keeper:{" "}
              <strong>
                {infra ? `${infra.keeperTbnb} tBNB` : infraLoading ? "Checking..." : infraError ? "Unavailable (RPC)" : "Pending"}
              </strong>
            </span>
            <span>·</span>
            <span>
              Dynamic MM:{" "}
              <strong>
                {infra
                  ? `${infra.demoOperatorsActive}/${infra.demoOperatorsTotal} ACTIVE`
                  : infraLoading
                    ? "Checking..."
                    : infraError
                      ? "Unavailable"
                      : "Pending"}
              </strong>
            </span>
            <span>·</span>
            <span>
              Orders:{" "}
              <strong>
                {infra
                  ? `${infra.totalOrders} (${infra.demoOrders} demo-MM + ${infra.externalOrders} separate/guest)`
                  : infraError
                    ? "Unavailable"
                    : `${proof.totalDisclosedDemoOrders + (proof.separateTestOrdersCount ?? 1)}+`}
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
                    : "Warming up"}
              </strong>
            </span>
            <span>·</span>
            {onOpenTechDrawer ? (
              <button type="button" className="link-inline-btn mono" onClick={onOpenTechDrawer}>
                Chain-56 Deployment &amp; Specs (Layer 2) &darr;
              </button>
            ) : (
              <a href="#bsc-mainnet-proof" className="footer-link mono">
                Chain-56 Deployment &amp; Specs (Layer 2) &darr;
              </a>
            )}
            <span>·</span>
            <button type="button" className="link-inline-btn mono" onClick={onJumpToProofs}>
              8-Probe ACL &amp; Proofs ↗
            </button>
          </div>
        </div>

        {/* Interactive 1-Click Guest Trade Card (Buy + Sell + Invite QR) */}
        <div className="sample-encrypt-card" aria-label="1-Click Guest Sealed Order Sandbox">
          <div className="sample-card-head">
            <div>
              <div className="sample-card-title">Wallet-Free Sealed Bidding — Try in 30s (No MetaMask)</div>
              <div className="muted-inline">
                Tab-local wallet · Chain-97 faucet gas · browser WASM encrypt · live Buy or Sell settlement + instant
                break-in test on your own order.
              </div>
            </div>
            <span className="badge badge-bid">CHAIN 97 TESTNET</span>
          </div>

          {/* Buy / Sell Guest Side Toggle */}
          <div className="side-toggle" role="group" aria-label="Guest order side">
            <button
              type="button"
              className={guestSide === "buy" ? "side-btn buy active" : "side-btn buy"}
              aria-pressed={guestSide === "buy"}
              disabled={busy}
              onClick={() => handleGuestSideToggle("buy")}
            >
              Guest Buy cWBNB
            </button>
            <button
              type="button"
              className={guestSide === "sell" ? "side-btn sell active" : "side-btn sell"}
              aria-pressed={guestSide === "sell"}
              disabled={busy}
              onClick={() => handleGuestSideToggle("sell")}
            >
              Guest Sell cWBNB
            </button>
          </div>

          <div className="sample-controls">
            <div className="sample-inputs-row">
              <label className="field-inline">
                <span>
                  Quantity (lots · {guestSide === "sell" ? `max ${MAX_GUEST_SELL_LOTS}` : "1 lot = 10⁻⁶ BNB"})
                </span>
                <input
                  type="number"
                  min={10}
                  max={maxLotsForSide}
                  step={5}
                  className="input mono"
                  aria-label="Guest order quantity in lots"
                  value={guestLotsInput}
                  onChange={(e) => setGuestLotsInput(e.target.value)}
                />
              </label>
              <label className="field-inline">
                <span>{guestSide === "buy" ? "Max Buy Limit" : "Min Sell Limit"} (live Chain-97 ladder)</span>
                <select
                  className="input mono"
                  aria-label="Guest order limit price"
                  value={clampedLevel}
                  onChange={(e) => {
                    setGuestLevel(Number(e.target.value));
                    setHasCustomGuestLevel(true);
                  }}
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

            <div className="guest-chips-bar">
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
                className="chip-btn mono"
                aria-expanded={showInvitePanel}
                onClick={() => setShowInvitePanel((v) => !v)}
              >
                {showInvitePanel ? "Hide Batch Invite & QR" : "Invite Trader (Link + QR)"}
              </button>
            </div>

            <button
              type="button"
              className={guestSide === "buy" ? "btn btn-primary btn-block" : "btn btn-ask btn-block"}
              disabled={busy}
              onClick={() => void handlePlaceRealSealedOrder()}
            >
              {busy
                ? `Executing Live Sealed ${guestSide.toUpperCase()} on Chain 97...`
                : guestSide === "buy"
                  ? `Place a Real Sealed Buy (${formatLots(parsedLots)} lots · max ${formatUsdPrice(selectedTick.price)})`
                  : `Place a Real Sealed Sell (${formatLots(parsedLots)} lots · min ${formatUsdPrice(selectedTick.price)})`}
            </button>
          </div>

          {/* Shareable Batch Invite Link + Offline SVG QR */}
          {showInvitePanel && (
            <div className="invite-share-panel" aria-label="Shareable batch invite link and offline QR code">
              <div className="invite-share-body">
                <div className="invite-share-copy">
                  <div className="muted-label mono">
                    MULTI-PARTICIPANT BATCH INVITE · TARGET BATCH #{targetInviteBatch}
                  </div>
                  <p className="muted-inline" style={{ margin: "2px 0 6px" }}>
                    Share this link or scan the offline SVG QR so a counterparty joins live Batch #{targetInviteBatch}{" "}
                    on the <strong>{suggestedCounterpartySide.toUpperCase()}</strong> side in the same 60s window.
                  </p>
                  <div className="invite-url-row">
                    <input
                      id={inviteInputId}
                      type="text"
                      readOnly
                      className="input mono invite-url-input"
                      aria-label="Shareable batch invite URL"
                      value={inviteUrl}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <span className="copy-control-wrap">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm copy-invite-btn"
                        data-copied={inviteCopyState === "copied" ? "" : undefined}
                        data-failed={inviteCopyState === "failed" ? "" : undefined}
                        onClick={() => void handleCopyInviteLink()}
                      >
                        <span aria-hidden="true">{inviteCopyState === "copied" ? "✓" : "⧉"}</span>{" "}
                        {inviteCopyState === "copied"
                          ? "Copied"
                          : inviteCopyState === "failed"
                            ? "Retry Copy"
                            : "Copy Link"}
                      </button>
                      <span
                        className={inviteCopyAnnouncement ? "copy-status-tip visible mono" : "copy-status-tip mono"}
                        role="status"
                      >
                        {inviteCopyAnnouncement}
                      </span>
                    </span>
                  </div>
                </div>
                <div className="invite-qr-frame" aria-label={`QR code for Batch #${targetInviteBatch} invite link`}>
                  <svg
                    role="img"
                    aria-label={`Scan to join Callbook Exchange Batch #${targetInviteBatch}`}
                    width="96"
                    height="96"
                    viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                    shapeRendering="crispEdges"
                  >
                    <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#ffffff" />
                    <path d={qrSvg.pathD} fill="#0b0e11" />
                  </svg>
                  <span className="muted-label mono">Offline SVG QR (v{qrSvg.version})</span>
                </div>
              </div>
            </div>
          )}

          <p className="privacy-tip" style={{ margin: "0.25rem 0 0" }}>
            Testnet disclosure: Chain 97 test assets, tab-local ephemeral wallet, and self-operated CSPRNG demo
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

          {/* Break-In 2.0 on Guest's Own Freshly Submitted Order */}
          {submittedOrderRef && (
            <div className="own-breakin-bar mono">
              <div className="own-breakin-head">
                <span>
                  Your Order #{submittedOrderRef.orderId} ({submittedOrderRef.side.toUpperCase()}) is sealed on Chain 97:
                </span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={ownBreakInBusy}
                  onClick={() => void handleBreakIntoOwnOrder(submittedOrderRef)}
                >
                  {ownBreakInBusy
                    ? "Attacking Your Order With Random Wallet..."
                    : `Try to Break Into My Own Order #${submittedOrderRef.orderId}`}
                </button>
              </div>
              {ownBreakInError && <div className="text-ask">{ownBreakInError}</div>}
              {ownBreakInResult && (
                <div className="relayer-verdict-box" role="status">
                  <div className="relayer-verdict-head">
                    <strong>
                      Stranger Attack on Your Order #{ownBreakInResult.orderId} REFUSED ({ownBreakInResult.totalElapsedMs} ms)
                    </strong>
                    <span className="badge badge-ask">
                      HTTP {ownBreakInResult.relayer.httpStatus} · {ownBreakInResult.relayer.errorLabel}
                    </span>
                  </div>
                  <div className="muted-inline">
                    Random stranger <code>{shortenHash(ownBreakInResult.attackerAddress, 8, 6)}</code>:{" "}
                    {ownBreakInResult.aclChecks.map((c) => `${c.field}=${c.persistAllowed ? "ALLOW" : "false"}`).join(" · ")}{" "}
                    (only your own EIP-712 signature can decrypt your order).
                  </div>
                  <pre className="relayer-raw-pre">{ownBreakInResult.relayer.rawMessage}</pre>
                </div>
              )}
            </div>
          )}

          {/* Side-by-Side Settled Result: Your Private Receipt vs Public Ciphertexts */}
          {settledResult && (
            <div className="guest-outcome-grid mono" aria-label="Settled guest trade comparison">
              <div className="outcome-card outcome-private">
                <div className="outcome-head">
                  <strong>Your Decrypted Receipt (Private · {settledResult.side.toUpperCase()})</strong>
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
                    <span className="muted-label">{settledResult.side === "buy" ? "You Saved" : "Price Gain"}</span>
                    <strong className="text-bid">
                      +${settledResult.savedPerBnbUsd}/BNB ({settledResult.savedPct}%)
                    </strong>
                  </div>
                </div>
                <div className="muted-inline">
                  {settledResult.side === "buy" ? (
                    <>
                      Fill: {formatLots(settledResult.fillLots)} / {formatLots(settledResult.lots)} lots · Paid{" "}
                      {formatRawUsdc(settledResult.paymentRaw)} · Refunded {formatRawUsdc(settledResult.refundRaw)}
                    </>
                  ) : (
                    <>
                      Sold: {formatLots(settledResult.fillLots)} / {formatLots(settledResult.lots)} lots · Proceeds{" "}
                      {formatRawUsdc(settledResult.paymentRaw)} · Unfilled Refund {formatLots(settledResult.refundRaw)} lots cWBNB
                    </>
                  )}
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
                <div className="muted-inline">
                  Batch #{settledResult.batchId} settled clearing fields (control group) are public, while your individual
                  size, limit, and fill remain ACL-sealed.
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
                  <span className="muted-label">Encoded Calldata ({sampleFallback.side.toUpperCase()})</span>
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
