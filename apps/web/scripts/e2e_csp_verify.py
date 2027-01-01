#!/usr/bin/env python3
"""Real headless Chromium E2E verification under production public/_headers CSP + COOP/COEP (v6).

Serves apps/web/dist/ with the exact headers parsed from apps/web/public/_headers, then verifies:
1. window.crossOriginIsolated === true and SharedArrayBuffer is available.
2. Trade tab renders by default with the v6 product hero ("Trade size without showing size. Try to break it."),
   auto-loaded Chain-97 live infrastructure telemetry (no "Click Refresh"), and Crack This Order challenge.
3. Crack It tab: v5 130-80=50 subtraction demo + v6 guess form + owner receipt reveal.
4. Proofs tab: Rolling Price-Ladder Discovery table, 1-Bit Best-Execution Attester proof,
   8-Probe Live BNB_ACL_HOST Isolation Matrix, Attempt Unauthorized Decrypt (ACL DENIED),
   Live KMS Public Decryption (EXACT 6/6 MATCH), and Forensic Diff (0 bytes delta).
5. How It Works tab: ConfidentialTokenWrappersRegistry live check (REGISTRY VERIFIED).
6. Trading Desk under Trade tab with injected mock EIP-1193 wallet on Chain 97:
   - Initializes @zama-fhe/sdk with ZERO CSP violations and generates real submitBuy calldata in browser WASM.
"""

from __future__ import annotations

import functools
import http.server
import os
import pathlib
import socketserver
import sys
import threading
import time

from playwright.sync_api import sync_playwright

WEB_ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST_DIR = WEB_ROOT / "dist"
HEADERS_FILE = WEB_ROOT / "public" / "_headers"


def find_chromium_executable() -> str | None:
    env_path = os.environ.get("CHROMIUM_EXECUTABLE_PATH", "").strip()
    if env_path and pathlib.Path(env_path).exists():
        return env_path
    local_app = os.environ.get("LOCALAPPDATA")
    candidates: list[pathlib.Path] = []
    if local_app:
        pw_dir = pathlib.Path(local_app) / "ms-playwright"
        if pw_dir.exists():
            candidates.extend(sorted(pw_dir.glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"), reverse=True))
            candidates.extend(sorted(pw_dir.glob("chromium-*/**/chrome.exe"), reverse=True))
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def parse_cf_headers(path: pathlib.Path) -> list[tuple[str, str]]:
    headers: list[tuple[str, str]] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith("/*"):
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            headers.append((k.strip(), v.strip()))
    return headers


class ProductionHeaderHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, directory: str, extra_headers: list[tuple[str, str]], **kwargs):
        self._extra_headers = extra_headers
        super().__init__(*args, directory=directory, **kwargs)

    def end_headers(self) -> None:
        for k, v in self._extra_headers:
            self.send_header(k, v)
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        return


def main() -> int:
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: apps/web/dist not found. Run `npm run build` first.", file=sys.stderr)
        return 1

    prod_headers = parse_cf_headers(HEADERS_FILE)
    handler = functools.partial(
        ProductionHeaderHandler,
        directory=str(DIST_DIR),
        extra_headers=prod_headers,
    )
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"

    csp_violations: list[str] = []
    console_errors: list[str] = []
    intercepted_txs: list[dict] = []

    try:
        with sync_playwright() as p:
            exe = find_chromium_executable()
            launch_kwargs = {"headless": True}
            if exe:
                launch_kwargs["executable_path"] = exe
            browser = p.chromium.launch(**launch_kwargs)
            context = browser.new_context(viewport={"width": 1280, "height": 900})
            page = context.new_page()

            page.add_init_script(
                """
                window.__interceptedTxs = [];
                window.__cspViolations = [];
                document.addEventListener('securitypolicyviolation', (e) => {
                  window.__cspViolations.push(`${e.violatedDirective} blocked ${e.blockedURI}`);
                });
                const mockAddr = '0x120F3C9D46EC5fd8CB9714217510d816261b0443';
                window.ethereum = {
                  isMetaMask: true,
                  on() {},
                  removeListener() {},
                  async request({ method, params }) {
                    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [mockAddr];
                    if (method === 'eth_chainId') return '0x61';
                    if (method === 'eth_sendTransaction') {
                      window.__interceptedTxs.push(params[0]);
                      return '0x' + 'ab'.repeat(32);
                    }
                    throw new Error('Unsupported mock method: ' + method);
                  },
                };
                """
            )

            relayer_400_seen: list[str] = []
            page.on(
                "response",
                lambda resp: relayer_400_seen.append(resp.url)
                if resp.status == 400 and "relayer.testnet.zama.org/v2/user-decrypt" in resp.url
                else None,
            )
            page.on(
                "console",
                lambda msg: console_errors.append(msg.text)
                if msg.type == "error"
                else None,
            )

            page.goto(base_url, wait_until="networkidle")

            # 1. Verify crossOriginIsolated + SharedArrayBuffer
            iso = page.evaluate(
                "() => ({ isolated: window.crossOriginIsolated, sab: typeof SharedArrayBuffer === 'function' })"
            )
            print(f"[e2e] isolation: {iso}")
            assert iso["isolated"] is True, "crossOriginIsolated must be true"
            assert iso["sab"] is True, "SharedArrayBuffer must be available"

            # 2. Verify Trade default tab + Break-In 2.0 above-the-fold CTA at 1280x720 + auto-synced Chain-97 state
            page.set_viewport_size({"width": 1280, "height": 720})
            page.get_by_role("heading", name="Trade size without showing size. Try to break it.").wait_for(timeout=10_000)
            page.get_by_text("888 sealed values · 0 opened", exact=True).wait_for(timeout=10_000)
            page.get_by_text("Synced live Chain 97 Batch").wait_for(timeout=25_000)
            fold_metrics = page.evaluate(
                """() => {
                  const cta = document.querySelector('.hero-actions .btn-primary');
                  const overflow1280 = document.documentElement.scrollWidth - document.documentElement.clientWidth;
                  return {
                    ctaBottom: cta ? Math.round(cta.getBoundingClientRect().bottom) : -1,
                    overflow1280,
                  };
                }"""
            )
            print(f"[e2e] 1280x720 fold check: {fold_metrics}")
            assert fold_metrics["overflow1280"] <= 1, f"Horizontal overflow at 1280px: {fold_metrics}"
            assert 0 < fold_metrics["ctaBottom"] <= 720, f"Primary CTA fell below 720px fold: {fold_metrics}"

            # Check Invite Trader offline SVG QR toggle + Guest Sell toggle
            page.get_by_role("button", name="Guest Sell cWBNB").click()
            page.get_by_role("button", name="Invite Trader (Link + QR)").click()
            page.locator(".invite-qr-frame svg path").wait_for(timeout=5_000)
            page.get_by_role("button", name="Hide Batch Invite & QR").click()
            page.get_by_role("button", name="Guest Buy cWBNB").click()
            print("[e2e] Guest Sell toggle & Offline SVG QR invite verified")

            # Check 390px mobile zero-overflow on Trade & How It Works tabs
            page.set_viewport_size({"width": 390, "height": 844})
            overflow_trade_390 = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            page.get_by_role("tab", name="How It Works").click()
            overflow_how_390 = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            print(f"[e2e] 390px mobile overflow check: trade={overflow_trade_390}px, how={overflow_how_390}px")
            assert overflow_trade_390 <= 1, f"390px Trade tab overflow: {overflow_trade_390}px"
            assert overflow_how_390 <= 1, f"390px How It Works tab overflow: {overflow_how_390}px"
            page.set_viewport_size({"width": 1280, "height": 900})
            page.get_by_role("tab", name="Trade").click()

            t_brk = time.time()
            page.get_by_role("button", name="Try to Break Into Order #5 (Live Zama ACL + Relayer Probe)").click()
            page.get_by_text("ATTACK REFUSED LIVE").wait_for(timeout=25_000)
            raw_relayer_msg = page.locator(".relayer-raw-pre").inner_text(timeout=10_000)
            assert "check=isAllowed(user 0x" in raw_relayer_msg, f"Unexpected relayer refusal payload: {raw_relayer_msg}"
            print(f"[e2e] Live Zama ACL + Relayer v2 Break-In probe returned verbatim ACL rejection in {time.time() - t_brk:.1f}s")

            # 3. Verify Crack It tab
            page.get_by_role("tab", name="Crack It").click()
            page.get_by_role("button", name="Run v5 Subtraction").click()
            page.get_by_text("EXACT EXTRACTION CONFIRMED").wait_for(timeout=5_000)
            page.get_by_placeholder("e.g. 250").fill("250")
            page.get_by_role("button", name="Try to Crack It").click()
            page.get_by_text("Public Feasibility Check for Guess = 250 lots").wait_for(timeout=5_000)
            print("[e2e] Crack It v5 vs v6 challenge verified")

            # 4. Verify Proofs tab: 8-Probe ACL + Attempt Unauthorized Decrypt + KMS 6/6 + Forensic Diff
            page.get_by_role("tab", name="Proofs").click()
            page.get_by_role("button", name="Run 8-Probe Live ACL Matrix (Zero Wallet)").click()
            page.get_by_text("EXPIRY = 0 (PASS)").wait_for(timeout=25_000)
            print("[e2e] 8-Probe Live BNB_ACL_HOST Isolation Matrix passed")

            page.get_by_role("button", name="Attempt Unauthorized Decrypt (Live Check)").click()
            page.get_by_text("ACL DENIED (persistAllowed = false)").wait_for(timeout=20_000)
            print("[e2e] Live Attempt Unauthorized Decrypt blocked by BNB_ACL_HOST")

            t_kms = time.time()
            page.get_by_role("button", name="Re-Verify Live KMS Public Decryption (Zero Wallet)").first.click()
            page.get_by_text("EXACT 6/6 MATCH").wait_for(timeout=45_000)
            print(f"[e2e] Live KMS public-decrypt verified in {time.time() - t_kms:.1f}s")

            page.get_by_role("button", name="Run Live Forensic Diff (Zero Wallet)").click()
            page.get_by_text("0 bytes delta (IDENTICAL)").wait_for(timeout=25_000)
            print("[e2e] Live On-Chain Forensic Diff confirmed 0-byte calldata delta")

            # 5. Verify How It Works -> Wrapper Registry live check
            page.get_by_role("tab", name="How It Works").click()
            page.get_by_role("button", name="Verify Wrappers On-Chain (Zero Wallet)").click()
            page.get_by_text("REGISTRY VERIFIED (LIVE TRUE)").wait_for(timeout=25_000)
            print("[e2e] Live ConfidentialTokenWrappersRegistry check passed")

            # 6. Switch back to Trade -> connect mock wallet -> browser WASM FHE encrypt + submitBuy
            page.get_by_role("tab", name="Trade").click()
            page.get_by_role("button", name="Connect Wallet").click()

            t_init = time.time()
            init_btn = page.get_by_role("button", name="Initialize @zama-fhe/sdk (Chain 97)")
            if init_btn.count() > 0 and init_btn.is_visible() and init_btn.is_enabled():
                init_btn.click()
            page.get_by_text("Ready on Chain 97").wait_for(timeout=45_000)
            print(f"[e2e] Browser @zama-fhe/sdk ready under strict CSP in {time.time() - t_init:.1f}s")

            t_enc = time.time()
            page.locator("form.order-form button[type='submit']").click()
            page.wait_for_function("() => window.__interceptedTxs.length > 0", timeout=60_000)
            intercepted_txs = page.evaluate("() => window.__interceptedTxs")
            print(
                f"[e2e] Browser TFHE encrypt + submitBuy calldata generated in {time.time() - t_enc:.1f}s "
                f"(data={len(intercepted_txs[0]['data'])} chars, to={intercepted_txs[0]['to']})"
            )

            csp_violations = page.evaluate("() => window.__cspViolations")
            browser.close()

        # Filter only the single intentional HTTP 400 logged by Chromium from our live unauthorized /v2/user-decrypt probe
        unexpected_console_errors = [
            e
            for e in console_errors
            if not (
                len(relayer_400_seen) > 0
                and e == "Failed to load resource: the server responded with a status of 400 ()"
            )
        ]
        assert len(csp_violations) == 0, f"CSP violations detected: {csp_violations}"
        assert len(relayer_400_seen) >= 1, "Expected live Zama Relayer v2 HTTP 400 response during Break-In probe"
        assert len(unexpected_console_errors) == 0, f"Console errors detected: {unexpected_console_errors}"
        assert len(intercepted_txs) == 1 and intercepted_txs[0]["data"].startswith("0x")
        print("=== V6 E2E CSP + BROWSER ENCRYPTION + LIVE RELAYER BREAK-IN + 8-PROBE ACL + LIVE KMS PASSED ===")
        return 0
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
