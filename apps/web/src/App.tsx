import { useEffect, useMemo, useRef, useState } from "react";
import { ArchitectureProofBand } from "./components/ArchitectureProofBand";
import { ConservationProof } from "./components/ConservationProof";
import { CrackThisOrder } from "./components/CrackThisOrder";
import { GuestTradeSandbox } from "./components/GuestTradeSandbox";
import { LiveBreakInProbe } from "./components/LiveBreakInProbe";
import { LiveProofExplorer } from "./components/LiveProofExplorer";
import { OrderWatchingLab } from "./components/OrderWatchingLab";
import { TopBar, type AppMode } from "./components/TopBar";
import { TradingDesk } from "./components/TradingDesk";
import { VisibilityReadiness } from "./components/VisibilityReadiness";
import {
  initializeBrowserZamaSdk,
  type BrowserFheSession,
  type LiveFheSdkStatus,
} from "./lib/fheSdk";
import { detectWasmIsolation } from "./lib/isolation";
import {
  connectInjectedWallet,
  initEip6963Discovery,
  subscribeWalletEvents,
  switchToBscTestnet,
  type WalletSession,
} from "./lib/wallet";
import { isAddress } from "viem";

const GITHUB_REPO_URL = "https://github.com/sidecoo/callbook-exchange";
const DEMO_VIDEO_URL = "https://youtu.be/NHmp1kEdpEc";

type TabId = "trade" | "crack" | "proofs" | "how";

const TABS: { id: TabId; label: string; tag: string }[] = [
  { id: "trade", label: "Trade", tag: "1-Click Live" },
  { id: "crack", label: "Crack It", tag: "v5 vs v6" },
  { id: "proofs", label: "Proofs", tag: "Chain 97 · ACL" },
  { id: "how", label: "How It Works", tag: "24-Batch · Model" },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("trade");
  const [mode, setMode] = useState<AppMode>("testnet");
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [fheSession, setFheSession] = useState<BrowserFheSession | null>(null);
  const [liveFheSdkStatus, setLiveFheSdkStatus] = useState<LiveFheSdkStatus>("unloaded");
  const [liveFheSdkError, setLiveFheSdkError] = useState<string | null>(null);
  const [fhePreloaded, setFhePreloaded] = useState<boolean>(false);
  const [techDrawerOpen, setTechDrawerOpen] = useState<boolean>(false);
  const techDrawerRef = useRef<HTMLDetailsElement | null>(null);
  const fheInitPromiseRef = useRef<Promise<BrowserFheSession | null> | null>(null);
  const fheSessionRef = useRef<BrowserFheSession | null>(null);
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    trade: null,
    crack: null,
    proofs: null,
    how: null,
  });

  const wasmStatus = useMemo(() => detectWasmIsolation(), []);

  useEffect(() => {
    initEip6963Discovery();
  }, []);

  // Background preload of @zama-fhe/sdk Web Worker & FHE key material on page idle
  useEffect(() => {
    const isTestEnv =
      typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isTestEnv || fheInitPromiseRef.current || fheSession) return;

    let cancelled = false;
    const startWarmup = () => {
      if (cancelled || fheInitPromiseRef.current) return;
      setLiveFheSdkStatus("loading");
      const p: Promise<BrowserFheSession | null> = initializeBrowserZamaSdk({ walletAddress: null })
        .then((session) => {
          if (cancelled) {
            session.dispose();
            return null;
          }
          setFheSession((prev) => {
            prev?.dispose();
            return session;
          });
          fheSessionRef.current = session;
          setFhePreloaded(true);
          setLiveFheSdkStatus("ready");
          return session;
        })
        .catch(() => {
          if (!cancelled) {
            setLiveFheSdkStatus("unloaded");
          }
          return null;
        })
        .finally(() => {
          if (fheInitPromiseRef.current === p) {
            fheInitPromiseRef.current = null;
          }
        });
      fheInitPromiseRef.current = p;
    };

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const idleId = w.requestIdleCallback(startWarmup, { timeout: 1200 });
      return () => {
        cancelled = true;
        w.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(startWarmup, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    fheSessionRef.current = fheSession;
    return () => {
      fheSession?.dispose();
    };
  }, [fheSession]);

  useEffect(() => {
    if (!wallet) return;
    return subscribeWalletEvents({
      onAccountsChanged: (accounts) => {
        setFheSession((prev) => {
          prev?.dispose();
          return null;
        });
        setLiveFheSdkStatus("unloaded");
        if (accounts.length === 0 || !isAddress(accounts[0])) {
          setWallet(null);
          return;
        }
        setWallet((prev) =>
          prev ? { ...prev, address: accounts[0] as `0x${string}` } : prev
        );
      },
      onChainChanged: (newChainId) => {
        setFheSession((prev) => {
          prev?.dispose();
          return null;
        });
        setLiveFheSdkStatus("unloaded");
        setWallet((prev) =>
          prev
            ? { ...prev, chainId: newChainId, isTestnet97: newChainId === 97 }
            : prev
        );
      },
    });
  }, [wallet?.address, wallet?.chainId]);

  const handleEnsureZeroWalletFheSession = async (): Promise<BrowserFheSession> => {
    if (fheSessionRef.current) {
      return fheSessionRef.current;
    }
    if (fheInitPromiseRef.current) {
      const preloaded = await fheInitPromiseRef.current.catch(() => null);
      if (preloaded) return preloaded;
    }
    setLiveFheSdkError(null);
    setLiveFheSdkStatus("loading");
    const initRun = (async (): Promise<BrowserFheSession | null> => {
      try {
        const session = await initializeBrowserZamaSdk({ walletAddress: null });
        setFheSession((prev) => {
          prev?.dispose();
          return session;
        });
        fheSessionRef.current = session;
        setFhePreloaded(true);
        setLiveFheSdkStatus("ready");
        return session;
      } catch (err) {
        setLiveFheSdkStatus("error");
        setLiveFheSdkError(
          err instanceof Error
            ? err.message
            : "Failed to initialize @zama-fhe/sdk browser runtime for BSC Testnet (chain 97)."
        );
        throw err;
      }
    })();
    fheInitPromiseRef.current = initRun;
    try {
      const session = await initRun;
      if (!session) {
        throw new Error("Failed to initialize @zama-fhe/sdk browser runtime.");
      }
      return session;
    } finally {
      if (fheInitPromiseRef.current === initRun) {
        fheInitPromiseRef.current = null;
      }
    }
  };

  const handleInitFheSdk = async (relayerUrl?: string, explicitWallet?: WalletSession | null) => {
    if (fheInitPromiseRef.current) {
      await fheInitPromiseRef.current.catch(() => undefined);
    }
    setLiveFheSdkError(null);
    setLiveFheSdkStatus("loading");
    const activeWallet = explicitWallet !== undefined ? explicitWallet : wallet;
    const initRun = (async (): Promise<BrowserFheSession | null> => {
      try {
        const session = await initializeBrowserZamaSdk({
          relayerUrl,
          walletAddress: activeWallet?.isTestnet97 ? activeWallet.address : null,
        });
        setFheSession((prev) => {
          prev?.dispose();
          return session;
        });
        fheSessionRef.current = session;
        setFhePreloaded(false);
        setLiveFheSdkStatus("ready");
        return session;
      } catch (err) {
        setFheSession((prev) => {
          prev?.dispose();
          return null;
        });
        fheSessionRef.current = null;
        setLiveFheSdkStatus("error");
        setLiveFheSdkError(
          err instanceof Error
            ? err.message
            : "Failed to initialize @zama-fhe/sdk browser runtime for BSC Testnet (chain 97)."
        );
        throw err;
      }
    })();
    fheInitPromiseRef.current = initRun;
    try {
      await initRun;
    } finally {
      if (fheInitPromiseRef.current === initRun) {
        fheInitPromiseRef.current = null;
      }
    }
  };

  const handleSelectTab = (id: TabId) => {
    setActiveTab(id);
    const el = tabRefs.current[id];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = TABS[(idx + 1) % TABS.length].id;
      handleSelectTab(next);
      tabRefs.current[next]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = TABS[(idx - 1 + TABS.length) % TABS.length].id;
      handleSelectTab(prev);
      tabRefs.current[prev]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      handleSelectTab(TABS[0].id);
      tabRefs.current[TABS[0].id]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      const last = TABS[TABS.length - 1].id;
      handleSelectTab(last);
      tabRefs.current[last]?.focus();
    }
  };

  const handleOpenTechDrawer = () => {
    setTechDrawerOpen(true);
    window.requestAnimationFrame(() => {
      const el = techDrawerRef.current;
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  };

  const handleConnectWallet = async () => {
    setWalletError(null);
    try {
      const session = await connectInjectedWallet();
      setWallet(session);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Wallet connection failed.");
    }
  };

  const handleSwitchTestnet = async () => {
    setWalletError(null);
    try {
      await switchToBscTestnet();
      const session = await connectInjectedWallet();
      setWallet(session);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Failed to switch to BSC Testnet (chain 97).");
    }
  };

  return (
    <div className="app-shell">
      <TopBar
        mode={mode}
        onModeChange={setMode}
        wasmStatus={wasmStatus}
        liveFheSdkStatus={liveFheSdkStatus}
        liveFheInitMs={fheSession?.initMs ?? null}
        fhePreloaded={fhePreloaded}
        wallet={wallet}
        walletError={walletError}
        onConnectWallet={handleConnectWallet}
        onSwitchTestnet={handleSwitchTestnet}
        githubRepoUrl={GITHUB_REPO_URL}
        demoVideoUrl={DEMO_VIDEO_URL}
      />

      <nav className="tab-rail" aria-label="Terminal views">
        <div
          className="tablist"
          role="tablist"
          aria-label="Callbook Exchange modules"
          onKeyDown={handleTabKeyDown}
        >
          {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  tabRefs.current[tab.id] = node;
                }}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className="tab-btn"
                onClick={() => handleSelectTab(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="tab-tag mono">{tab.tag}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <main className="main-stage">
        <div role="tabpanel" aria-labelledby="tab-trade" hidden={activeTab !== "trade"}>
          {activeTab === "trade" && (
            <div className="trade-stage-stack">
              <GuestTradeSandbox
                fheSession={fheSession}
                liveFheSdkStatus={liveFheSdkStatus}
                fhePreloaded={fhePreloaded}
                onEnsureFheSession={handleEnsureZeroWalletFheSession}
                onJumpToCrackIt={() => handleSelectTab("crack")}
                onJumpToProofs={() => handleSelectTab("proofs")}
                onOpenTechDrawer={handleOpenTechDrawer}
                onSwitchToReplay={() => setMode("replay")}
              />
              <LiveBreakInProbe compact={true} onJumpToProofs={() => handleSelectTab("proofs")} />
              <details
                ref={techDrawerRef}
                id="bsc-mainnet-proof"
                className="tech-drawer"
                open={techDrawerOpen}
                onToggle={(e) => setTechDrawerOpen(e.currentTarget.open)}
              >
                <summary className="tech-drawer-summary">
                  <span className="tech-drawer-summary-copy">
                    <span className="tech-drawer-title">
                      Layer 2 · Technical Deployment Proofs, Architecture Specs &amp; BSC Mainnet (Chain 56)
                    </span>
                    <span className="tech-drawer-sub mono">
                      Deployed and verified on BSC Mainnet (Chain 56, 4/4 Sourcify + live euint64 wrap); interactive
                      sealed-order trading runs on BSC Testnet (Chain 97).
                    </span>
                  </span>
                  <span className="badge badge-neutral mono tech-drawer-pill">
                    {techDrawerOpen ? "Hide Specs & Chain-56 Tables" : "Inspect 4/4 Chain-56 & Specs"}
                  </span>
                </summary>
                <div className="tech-drawer-body">
                  <ArchitectureProofBand />
                </div>
              </details>
              <CrackThisOrder compact={true} onOpenFullChallenge={() => handleSelectTab("crack")} />
              <TradingDesk
                mode={mode}
                wasmStatus={wasmStatus}
                fheSession={fheSession}
                liveFheSdkStatus={liveFheSdkStatus}
                liveFheSdkError={liveFheSdkError}
                onInitFheSdk={handleInitFheSdk}
                wallet={wallet}
                onConnectWallet={handleConnectWallet}
                onSwitchTestnet={handleSwitchTestnet}
              />
            </div>
          )}
        </div>

        <div role="tabpanel" aria-labelledby="tab-crack" hidden={activeTab !== "crack"}>
          {activeTab === "crack" && (
            <div className="proof-layout">
              <CrackThisOrder />
            </div>
          )}
        </div>

        <div role="tabpanel" aria-labelledby="tab-proofs" hidden={activeTab !== "proofs"}>
          {activeTab === "proofs" && (
            <LiveProofExplorer
              fheSession={fheSession}
              liveFheSdkStatus={liveFheSdkStatus}
              liveFheSdkError={liveFheSdkError}
              fhePreloaded={fhePreloaded}
              onEnsureFheSession={handleEnsureZeroWalletFheSession}
              onOpenTradingDesk={() => handleSelectTab("trade")}
            />
          )}
        </div>

        <div role="tabpanel" aria-labelledby="tab-how" hidden={activeTab !== "how"}>
          {activeTab === "how" && (
            <div className="how-stage-stack">
              <OrderWatchingLab />
              <ConservationProof />
              <VisibilityReadiness
                wallet={wallet}
                onConnectWallet={handleConnectWallet}
                onSwitchTestnet={handleSwitchTestnet}
              />
            </div>
          )}
        </div>
      </main>

      <footer className="terminal-footer mono">
        <span>
          Callbook Exchange · Zama Track (Zama Developer Program Season 6) ·{" "}
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            GitHub Repository
          </a>{" "}
          ·{" "}
          <a
            href={DEMO_VIDEO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            Demo Video ↗
          </a>
        </span>
        <span>Unaudited testnet software · Admin-free contracts · Zero external analytics · MIT License</span>
      </footer>
    </div>
  );
}
