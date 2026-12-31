import { useId, useState } from "react";
import { CHAIN_97_ADDRESSES } from "../contracts/abi";
import { LIVE_CHAIN_97_PROOFS } from "../data/liveProofs";
import { formatLots, formatRawUsdc, formatUsdPrice, shortenHash } from "../lib/ladder";

interface CrackThisOrderProps {
  compact?: boolean;
  onOpenFullChallenge?: () => void;
}

/**
 * Interactive public adversarial challenge contrasting:
 *   - Left:  v5 Batch #9 flaw where hardcoded static demo-MM quotes (80@L17) allowed
 *            anyone to extract Order #17's exact size via `A_p - 80 = 130 - 80 = 50`.
 *   - Right: v6 CSPRNG dynamic per-batch demo MM (live Chain-97 evidence, 0 cross-batch
 *            handle reuse, 0/50 exact extractions in Monte Carlo audit), where visitors
 *            submit a guess and see mathematically why public clearing totals only yield
 *            a wide interval until the owner voluntarily reveals their decrypted receipt.
 */
export function CrackThisOrder({ compact = false, onOpenFullChallenge }: CrackThisOrderProps) {
  const explorer = CHAIN_97_ADDRESSES.EXPLORER_URL;
  const v6Bundle = LIVE_CHAIN_97_PROOFS.v6DynamicChallenge;
  const challenge = v6Bundle.batches[0];

  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  const [guessInput, setGuessInput] = useState<string>("");
  const [hasInteracted, setHasInteracted] = useState<boolean>(false);
  const [submittedGuess, setSubmittedGuess] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<boolean>(false);
  const [v5Solved, setV5Solved] = useState<boolean>(false);

  const parsedGuess = Number.parseInt(guessInput, 10);
  const isGuessValid =
    guessInput.trim() !== "" &&
    Number.isInteger(parsedGuess) &&
    parsedGuess >= 1 &&
    parsedGuess <= 100_000;
  const showValidationError = hasInteracted && !isGuessValid;

  const handleSubmitGuess = (e: React.FormEvent) => {
    e.preventDefault();
    setHasInteracted(true);
    if (!isGuessValid) return;
    setSubmittedGuess(parsedGuess);
  };

  const bounds = challenge.publicAttackerBounds;
  const guessInInterval =
    submittedGuess !== null &&
    submittedGuess >= bounds.minFeasibleLots &&
    submittedGuess <= bounds.maxFeasibleLots;
  const guessExactHit = submittedGuess !== null && submittedGuess === challenge.decrypted.q;

  return (
    <section className="panel crack-panel" aria-label="Crack This Order public privacy challenge">
      <div className="panel-head">
        <div>
          <h2>Crack This Order — v5 Vulnerability Fixed &amp; Live v6 Attack Challenge</h2>
          <p className="panel-subcopy">
            Most privacy projects only claim &ldquo;everything is encrypted.&rdquo; Here we openly publish our own v5
            demo-MM subtraction bug, show the exact fix deployed on Chain 97, and invite you to attack a live v6 batch
            using only public on-chain data.
          </p>
        </div>
        {compact && onOpenFullChallenge && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenFullChallenge}>
            Open Full Challenge &rarr;
          </button>
        )}
      </div>

      <div className="crack-grid">
        {/* LEFT COLUMN: Honest disclosure of v5 Batch #9 flaw */}
        <article className="crack-card crack-v5" aria-label="v5 Batch 9 static market-maker vulnerability">
          <div className="crack-card-head">
            <div>
              <span className="badge badge-ask">v5 DEMO MM FLAW · FIXED IN v6</span>
              <h3>Legacy v5 Batch #9 (Order #17)</h3>
            </div>
            <a
              href={`${explorer}/tx/0x2fdd7a3cb7c5dfb3f5665c503b10cf1bdc16cd031da04bd39ce2911782db5165`}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link mono"
            >
              Batch #9 settle tx ↗
            </a>
          </div>

          <p className="panel-subcopy">
            In v5, our testnet counterparty bot used fixed sizes (<code>80@L17, 90@L16, 100@L15</code>) committed in the
            public repo and reused the same encrypted handles across batches. Anyone reading public Chain-97 clearing
            totals could extract Order #17&apos;s exact hidden size in one subtraction:
          </p>

          <div className="crack-tuple-box mono">
            <div>
              <span className="muted-label">Clearing Price</span>
              <strong>$600 (Tick #16)</strong>
            </div>
            <div>
              <span className="muted-label">Matched Volume T</span>
              <strong>170 lots</strong>
            </div>
            <div>
              <span className="muted-label">Priority Total A_p</span>
              <strong className="text-ask">130 lots</strong>
            </div>
            <div>
              <span className="muted-label">Marginal Total A_lvl</span>
              <strong>220 lots</strong>
            </div>
          </div>

          <div className="crack-exploit-box mono">
            <div>Known v5 bot bid above Tick #16: <strong>80 lots</strong> (public in v5 repo)</div>
            <div>
              Public attacker subtraction:{" "}
              <strong>A_p (130) &minus; 80 = 50 lots</strong>
            </div>
            {v5Solved ? (
              <div className="text-ask" style={{ marginTop: "0.35rem" }}>
                EXACT EXTRACTION CONFIRMED: Order #17 true size was <strong>50 lots</strong> — 100% leaked by static
                counterparty sizes, even though the FHE ciphertext itself remained unbroken.
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                style={{ marginTop: "0.45rem" }}
                onClick={() => setV5Solved(true)}
              >
                Run v5 Subtraction (130 &minus; 80)
              </button>
            )}
          </div>
        </article>

        {/* RIGHT COLUMN: Live v6 Dynamic CSPRNG Challenge */}
        <article className="crack-card crack-v6" aria-label="v6 live dynamic batch attack challenge">
          <div className="crack-card-head">
            <div>
              <span className="badge badge-bid">v6 LIVE FIX · CSPRNG PER-BATCH</span>
              <h3>
                Live v6 Batch #{challenge.batchId} (Order #{challenge.orderId})
              </h3>
            </div>
            <a
              href={`${explorer}/tx/${challenge.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link mono"
            >
              Order #{challenge.orderId} tx ↗
            </a>
          </div>

          <p className="panel-subcopy">
            In v6, the Oracle counterparty bot draws fresh CSPRNG quantities (50–2,500 lots) and randomized priority
            tiers on <strong>every single batch</strong>, injecting at least 2 cover orders per side and re-encrypting
            fresh handles each time (<strong>{v6Bundle.crossBatchHandleReuseCount} raw calldata input-handle reuse</strong>{" "}
            verified across Chain-97 Batches #20 &amp; #22; <strong>0/50 exact extractions</strong> in offline Monte
            Carlo simulation, with ~1.5%–3.6% narrow &le;2-candidate edge cases in thin books). Try to guess Order #
            {challenge.orderId}&apos;s hidden size from the public clearing tuple below:
          </p>

          <div className="crack-tuple-box mono">
            <div>
              <span className="muted-label">Clearing Price</span>
              <strong className="text-gold">
                {formatUsdPrice(challenge.clearingPriceUsd)} (Tick #{challenge.result.k})
              </strong>
            </div>
            <div>
              <span className="muted-label">Matched Volume T</span>
              <strong>{formatLots(challenge.result.volume)} lots</strong>
            </div>
            <div>
              <span className="muted-label">Priority Total A_p</span>
              <strong>{formatLots(challenge.result.priority)} lots</strong>
            </div>
            <div>
              <span className="muted-label">Marginal Total A_lvl</span>
              <strong>{formatLots(challenge.result.level)} lots</strong>
            </div>
          </div>

          <div className="muted-inline mono" style={{ marginBottom: "0.55rem" }}>
            Public ciphertext handle: <code>{shortenHash(challenge.orderHandles.q, 14, 10)}</code> · Side: BUY ·{" "}
            {challenge.bidCount} bids / {challenge.askCount} asks
          </div>

          <form className="crack-guess-form" onSubmit={handleSubmitGuess} noValidate>
            <label htmlFor={inputId}>Your Guess for Order #{challenge.orderId} Size (integer lots)</label>
            <span id={hintId} className="field-hint">
              Enter any whole number between 1 and 100,000 lots.
            </span>
            <div className="input-action-row">
              <input
                id={inputId}
                type="number"
                inputMode="numeric"
                min={1}
                max={100000}
                step={1}
                required
                aria-invalid={showValidationError ? "true" : "false"}
                aria-describedby={showValidationError ? `${hintId} ${errorId}` : hintId}
                className={`input mono ${showValidationError ? "input-user-invalid" : ""}`}
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value)}
                onBlur={() => setHasInteracted(true)}
                placeholder="e.g. 250"
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Try to Crack It
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRevealed((r) => !r)}
              >
                {revealed ? "Hide Owner Receipt" : "Reveal Owner Receipt"}
              </button>
            </div>
            {showValidationError && (
              <div id={errorId} className="field-error-msg">
                <span role="img" aria-label="Error">
                  !
                </span>{" "}
                Please enter a whole integer between 1 and 100,000 lots.
              </div>
            )}
          </form>

          {submittedGuess !== null && (
            <div className="decrypted-box mono" role="status" style={{ marginTop: "0.6rem" }}>
              <div>
                <strong>Public Feasibility Check for Guess = {formatLots(submittedGuess)} lots:</strong>{" "}
                {guessExactHit ? (
                  <span className="text-gold">
                    Lucky blind guess! Still unprovable from public data alone —{" "}
                  </span>
                ) : guessInInterval ? (
                  <span className="text-bid">Consistent with public totals, just like thousands of other sizes — </span>
                ) : (
                  <span className="text-ask">Outside feasible public range — </span>
                )}
                public clearing totals (assuming Order #{challenge.orderId} filled, L &ge; k*) only constrain its size
                to the wide interval{" "}
                <strong>
                  [{formatLots(bounds.minFeasibleLots)}, {formatLots(bounds.maxFeasibleLots)}] lots
                </strong>{" "}
                (width: <strong>{formatLots(bounds.intervalWidthLots)} lots</strong>).
              </div>
              <div className="muted-inline" style={{ marginTop: "0.25rem" }}>
                Because counterparty sizes are freshly sampled via CSPRNG and re-encrypted per batch, subtraction has no
                known constant to cancel out.
              </div>
            </div>
          )}

          {revealed && (
            <div className="decrypted-box mono crack-reveal-box" style={{ marginTop: "0.6rem" }}>
              <div>
                <strong>Owner&apos;s Private EIP-712 Decrypted Receipt (Order #{challenge.orderId}):</strong>
              </div>
              <div>
                True Order Size: <strong>{formatLots(challenge.decrypted.q)} lots</strong> · Limit:{" "}
                <strong>
                  Tick #{challenge.decrypted.limit} ({formatUsdPrice(challenge.limitPriceUsd)})
                </strong>{" "}
                · Settled Clearing Price: <strong>{formatUsdPrice(challenge.clearingPriceUsd)}</strong>
              </div>
              <div>
                Fill: <strong>{formatLots(challenge.decrypted.fill)} lots</strong> · Paid:{" "}
                {formatRawUsdc(challenge.decrypted.payment)} · Refund: {formatRawUsdc(challenge.decrypted.refund)}
                {challenge.decrypted.priceImprovementPerBnbUsd > 0 && (
                  <strong className="text-bid">
                    {" "}
                    (+${challenge.decrypted.priceImprovementPerBnbUsd}/BNB = +{challenge.decrypted.priceImprovementPct}%)
                  </strong>
                )}
              </div>
              <div className="muted-inline" style={{ marginTop: "0.25rem" }}>
                Honest boundary: the self-operated demo-MM operator still knows its own quotes in testnet batches; in
                open multi-participant markets, independent traders hold mutually hidden sizes.
              </div>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
