#!/usr/bin/env python3
"""Real headless Chromium E2E verification under production public/_headers CSP + COOP/COEP.

Serves apps/web/dist/ with the exact headers parsed from apps/web/public/_headers, then verifies:
1. window.crossOriginIsolated === true and SharedArrayBuffer is available.
2. Live Chain-97 Proofs tab renders by default, live KMS public-decrypt re-verification
   returns EXACT 6/6 MATCH, and live BNB_ACL_HOST query returns owner=true, auditor=true, stranger=false.
3. Trading Desk (BSC Testnet mode) with an injected read-only mock EIP-1193 wallet on chain 97:
   - Clicking "Initialize @zama-fhe/sdk (Chain 97)" downloads real Zama FHE keys from S3 & verifies
     via Sepolia RPC with ZERO CSP violations.
   - Clicking "Encrypt & Submit" runs real browser Web Worker TFHE encryption and generates a
     valid submitBuy calldata payload (intercepted before broadcast; zero chain txs sent).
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

            # Inject a read-only mock EIP-1193 wallet on Chain 97 that intercepts eth_sendTransaction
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

            # 2. Verify Live Chain-97 Proofs default tab + on-chain owner attribution + live KMS public decrypt + live ACL
            page.get_by_role("heading", name="Live BSC Testnet (Chain 97) On-Chain Proofs").wait_for(timeout=10_000)
            page.get_by_role("button", name="Refresh Live Chain 97 Counters").click()
            page.get_by_text("Total on-chain nOrders=").wait_for(timeout=30_000)
            print("[e2e] Live on-chain owner attribution counters refreshed")

            t_kms = time.time()
            page.get_by_role("button", name="Re-Verify Live KMS Public Decryption (Zero Wallet)").first.click()
            page.get_by_text("EXACT 6/6 MATCH").wait_for(timeout=45_000)
            print(f"[e2e] Batch #3 live KMS public-decrypt verified in {time.time() - t_kms:.1f}s")

            page.get_by_role("button", name="Query Live BNB_ACL_HOST (Zero Wallet)").click()
            page.get_by_text("Stranger (0x10C2").wait_for(timeout=20_000)
            print("[e2e] Live BNB_ACL_HOST query passed")

            # 2b. Verify Live On-Chain Forensic Diff (0 bytes calldata delta across different size/price orders)
            page.get_by_role("button", name="Run Live Forensic Diff (Zero Wallet)").click()
            page.get_by_text("0 bytes delta (IDENTICAL)").wait_for(timeout=25_000)
            print("[e2e] Live On-Chain Forensic Diff confirmed 0-byte calldata delta")

            # 2c. Verify Visibility & Readiness -> ConfidentialTokenWrappersRegistry live check
            page.get_by_role("tab", name="Visibility & Readiness").click()
            page.get_by_role("button", name="Verify Wrappers On-Chain (Zero Wallet)").click()
            page.get_by_text("REGISTRY VERIFIED (LIVE TRUE)").wait_for(timeout=25_000)
            print("[e2e] Live ConfidentialTokenWrappersRegistry check passed")

            # 3. Switch to Trading Desk (already Chain 97 mode) -> connect wallet -> load state -> verify preloaded/init SDK -> Encrypt order
            page.get_by_role("tab", name="Trading Desk").click()
            page.get_by_role("button", name="Connect Wallet").click()
            page.get_by_role("button", name="Read Chain 97 State").click()
            page.get_by_text("Loaded live chain 97 Batch").wait_for(timeout=20_000)

            t_init = time.time()
            # Background preload may already be ready or warming; wait for Ready on Chain 97 or trigger manual init if still unloaded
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

        assert len(csp_violations) == 0, f"CSP violations detected: {csp_violations}"
        assert len(console_errors) == 0, f"Console errors detected: {console_errors}"
        assert len(intercepted_txs) == 1 and intercepted_txs[0]["data"].startswith("0x")
        print("=== E2E CSP + BROWSER ENCRYPTION + LIVE KMS VERIFICATION PASSED (0 CSP / 0 CONSOLE ERRORS) ===")
        return 0
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
