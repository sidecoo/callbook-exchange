#!/usr/bin/env node
/**
 * Adversarial subtraction-attack & calldata handle-reuse verification for Callbook Exchange
 * v6 Dynamic CSPRNG Demo MM (offline Monte Carlo simulation + exact Clearing.sol parity checks).
 *
 * Models a public observer who knows:
 *   - The exact on-chain 6-field clearing tuple (ok, k*, T, buyersRationed, A_p, A_lvl)
 *   - The public side of the external order (BUY) and assumes the external order filled (L_ext >= k*)
 *   - The full open-source algorithm in scripts/demo-mm/counterparty-bot.ts (ranges & tick pools)
 *
 * Matches contracts/src/Clearing.sol bit-for-bit:
 *   - flags[k] = (D[k] >= S[k]), count = sum(flags), k_left = count - 1, k_right = count
 *   - a = S[k_left], b = D[k_right], left = (a >= b) -> selects the HIGHEST feasible tick on ties
 *   - MIN_FUNDED_PER_SIDE = 3 quorum gate
 *
 * Also checks:
 *   - Exact feasible candidate-set inference combining BOTH A_p and (A_lvl - A_p) when buyersRationed=true,
 *     and deducting guaranteed active demo buys from T when buyersRationed=false.
 *   - Exact published bounds for Chain-97 Batch #20 ([1, 2523]) and Batch #22 ([1, 1337]).
 *   - Calldata input ciphertext handle reuse detection (decoding raw submitBuy/submitSell calldata args,
 *     NOT post-computation receipt handles), verified with a negative test that fails on intentional reuse.
 */

import assert from "node:assert/strict";
import { randomInt } from "node:crypto";

export const MIN_LOT = 50;
export const MAX_LOT = 2500;
export const MAX_SIDE_TOTAL = 8000;
export const MIN_FUNDED_PER_SIDE = 3;

export const DEMO_BUY_TICK_SUPPORTS_2 = [
  [19, 20, 21], // buy tier 0
  [16, 17, 18], // buy tier 1
];

function pick(arr) {
  return arr[randomInt(0, arr.length)];
}

export function drawBoundedSideLots() {
  const raw = [
    randomInt(MIN_LOT, MAX_LOT + 1),
    randomInt(MIN_LOT, MAX_LOT + 1),
    randomInt(MIN_LOT, MAX_LOT + 1),
  ];
  const sum = raw[0] + raw[1] + raw[2];
  if (sum <= MAX_SIDE_TOTAL) return raw;
  const s = MAX_SIDE_TOTAL / sum;
  return raw.map((v) => Math.max(MIN_LOT, Math.floor(v * s)));
}

/**
 * Exact plaintext replica of contracts/src/Clearing.sol (_flags -> _edges -> _choose -> _collect).
 * On equal-volume plateaus, picks the HIGHEST tick where D[k] >= S[k] (k_left = count - 1) if a >= b,
 * or k_right = count if b > a.
 */
export function clearBatchExact(orders, n = 32) {
  const D = new Array(n).fill(0);
  const S = new Array(n).fill(0);
  let fundedBids = 0;
  let fundedAsks = 0;

  for (const o of orders) {
    if (o.lots <= 0) continue;
    const lvl = Math.min(o.level, n - 1);
    if (o.side === "buy") {
      fundedBids += 1;
      for (let k = 0; k <= lvl; k++) D[k] += o.lots;
    } else {
      fundedAsks += 1;
      for (let k = lvl; k < n; k++) S[k] += o.lots;
    }
  }

  let count = 0;
  const flags = new Array(n);
  for (let k = 0; k < n; k++) {
    flags[k] = D[k] >= S[k];
    if (flags[k]) count += 1;
  }

  const a = count > 0 ? S[count - 1] : 0;
  const b = count < n ? D[count] : 0;
  const left = a >= b;
  const volume = left ? a : b;
  const kStar = left ? count - 1 : count;
  const quorum = fundedBids >= MIN_FUNDED_PER_SIDE && fundedAsks >= MIN_FUNDED_PER_SIDE;
  const ok = quorum && volume > 0;

  if (!ok) {
    return { ok: false, k: 0, T: 0, buyersRationed: false, A_p: 0, A_lvl: 0 };
  }

  const buyersRationed = left;
  let A_p = 0;
  let A_lvl = 0;
  if (buyersRationed) {
    A_lvl = D[kStar];
    A_p = kStar + 1 < n ? D[kStar + 1] : 0;
  } else {
    A_lvl = S[kStar];
    A_p = kStar > 0 ? S[kStar - 1] : 0;
  }

  return { ok: true, k: kStar, T: volume, buyersRationed, A_p, A_lvl };
}

function mergeIntervals(intervals) {
  const valid = intervals
    .filter(([lo, hi]) => lo <= hi && hi >= 1)
    .map(([lo, hi]) => [Math.max(1, lo), hi])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (valid.length === 0) return [];
  const merged = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr[0] <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Computes the attacker's exact feasible set of integer sizes for a single external BUY order
 * given ONLY the public 6-field tuple, the demo-MM tick supports, and the assumption that the
 * external buy order filled (L_ext >= k*).
 *
 * Uses BOTH A_p and M = A_lvl - A_p when buyersRationed=true, and deducts guaranteed-active
 * demo buys (>= MIN_LOT each) from T when buyersRationed=false.
 */
export function inferExternalBuyFeasibleSet(pub, demoSupports = DEMO_BUY_TICK_SUPPORTS_2) {
  if (!pub.ok) {
    return { intervals: [], candidateCount: 0, minQ: 0, maxQ: 0, width: 0 };
  }

  if (!pub.buyersRationed) {
    // Sellers rationed => T == D[k*], the exact sum of all BUY orders with L >= k*.
    // Assuming the external buy order filled (L_ext >= k*), T = q_ext + sum(demo buys with L >= k*).
    let guaranteedDemoActive = 0;
    let maxDemoActive = 0;
    for (const sup of demoSupports) {
      const minTick = Math.min(...sup);
      const maxTick = Math.max(...sup);
      if (minTick >= pub.k) guaranteedDemoActive += 1;
      if (maxTick >= pub.k) maxDemoActive += 1;
    }
    const maxDemoSum = Math.min(maxDemoActive * MAX_LOT, MAX_SIDE_TOTAL);
    const minDemoSum = guaranteedDemoActive * MIN_LOT;
    const minQ = Math.max(1, pub.T - maxDemoSum);
    const maxQ = pub.T - minDemoSum;
    const intervals = mergeIntervals([[minQ, maxQ]]);
    const candidateCount = intervals.reduce((acc, [lo, hi]) => acc + (hi - lo + 1), 0);
    return {
      intervals,
      candidateCount,
      minQ: intervals.length ? intervals[0][0] : 0,
      maxQ: intervals.length ? intervals[intervals.length - 1][1] : 0,
      width: intervals.length ? intervals[intervals.length - 1][1] - intervals[0][0] : 0,
    };
  }

  // Buyers rationed => A_p = sum(buys with L > k*), M = A_lvl - A_p = sum(buys with L == k*).
  // Enumerate every valid placement of demo buys into {ABOVE, AT, BELOW} and external buy into {ABOVE, AT}.
  const A_p = pub.A_p;
  const M = pub.A_lvl - pub.A_p;
  const rawIntervals = [];

  const demoOptions = demoSupports.map((sup) => {
    const opts = [];
    if (sup.some((t) => t > pub.k)) opts.push("ABOVE");
    if (sup.includes(pub.k)) opts.push("AT");
    if (sup.some((t) => t < pub.k)) opts.push("BELOW");
    return opts;
  });

  function dfs(idx, cAbove, cAt) {
    if (idx === demoOptions.length) {
      for (const extPos of ["ABOVE", "AT"]) {
        const extTotal = extPos === "ABOVE" ? A_p : M;
        const otherTotal = extPos === "ABOVE" ? M : A_p;
        const cExt = extPos === "ABOVE" ? cAbove : cAt;
        const cOther = extPos === "ABOVE" ? cAt : cAbove;

        // Validate bucket WITHOUT external order
        const otherMin = cOther * MIN_LOT;
        const otherMax = Math.min(cOther * MAX_LOT, MAX_SIDE_TOTAL);
        if (cOther === 0) {
          if (otherTotal !== 0) continue;
        } else if (otherTotal < otherMin || otherTotal > otherMax) {
          continue;
        }

        // Compute feasible q_ext in bucket WITH external order (respecting MAX_SIDE_TOTAL across active demo buys)
        const remainingDemoSideCap = MAX_SIDE_TOTAL - otherTotal;
        if (cExt === 0) {
          if (extTotal >= 1) rawIntervals.push([extTotal, extTotal]);
        } else {
          const extDemoMin = cExt * MIN_LOT;
          const extDemoMax = Math.min(cExt * MAX_LOT, remainingDemoSideCap);
          if (extDemoMax < extDemoMin) continue;
          const lo = Math.max(1, extTotal - extDemoMax);
          const hi = extTotal - extDemoMin;
          if (lo <= hi) rawIntervals.push([lo, hi]);
        }
      }
      return;
    }

    for (const pos of demoOptions[idx]) {
      dfs(idx + 1, cAbove + (pos === "ABOVE" ? 1 : 0), cAt + (pos === "AT" ? 1 : 0));
    }
  }

  dfs(0, 0, 0);
  const intervals = mergeIntervals(rawIntervals);
  const candidateCount = intervals.reduce((acc, [lo, hi]) => acc + (hi - lo + 1), 0);
  return {
    intervals,
    candidateCount,
    minQ: intervals.length ? intervals[0][0] : 0,
    maxQ: intervals.length ? intervals[intervals.length - 1][1] : 0,
    width: intervals.length ? intervals[intervals.length - 1][1] - intervals[0][0] : 0,
  };
}

/**
 * Decodes the raw encrypted input handles `(qHandle, limitHandle)` directly from `submitBuy` / `submitSell`
 * transaction calldata (ABI layout: 4-byte selector + [0]=ladderId, [1]=maxBatchId, [2]=q, [3]=limit, [4]=proofOffset).
 * Checks raw submitted calldata ciphertexts — NOT post-computation `receipt.q`/`receipt.limit` handles.
 */
export function extractSubmitInputHandles(calldataHex) {
  const clean = String(calldataHex || "").replace(/^0x/i, "");
  if (clean.length < 8 + 64 * 5) {
    throw new Error(`Invalid submitBuy/submitSell calldata length: ${clean.length / 2} bytes`);
  }
  const selector = `0x${clean.slice(0, 8).toLowerCase()}`;
  const word = (idx) => `0x${clean.slice(8 + idx * 64, 8 + (idx + 1) * 64).toLowerCase()}`;
  return {
    selector,
    ladderId: word(0),
    maxBatchId: BigInt(word(1)),
    qInputHandle: word(2),
    limitInputHandle: word(3),
  };
}

/**
 * Verifies zero reuse of submitted calldata input ciphertext handles across two batches
 * (and zero duplicate handles within either batch). Returns `{ ok, reusedHandles }`.
 */
export function checkCalldataInputHandleReuse(batchACalldatas, batchBCalldatas) {
  const handlesA = batchACalldatas.flatMap((cd) => {
    const dec = extractSubmitInputHandles(cd);
    return [dec.qInputHandle, dec.limitInputHandle];
  });
  const handlesB = batchBCalldatas.flatMap((cd) => {
    const dec = extractSubmitInputHandles(cd);
    return [dec.qInputHandle, dec.limitInputHandle];
  });
  const setA = new Set(handlesA);
  const reusedHandles = handlesB.filter((h) => setA.has(h));
  const intraDupA = handlesA.length - setA.size;
  const intraDupB = handlesB.length - new Set(handlesB).size;
  return {
    ok: reusedHandles.length === 0 && intraDupA === 0 && intraDupB === 0,
    reusedHandles,
    intraDupA,
    intraDupB,
    checkedCount: handlesA.length + handlesB.length,
  };
}

function makeFakeSubmitCalldata(qHandleHex, limitHandleHex) {
  const selector = "e15f9a01"; // submitBuy placeholder selector
  const ladderId = "11".repeat(32);
  const maxBatchId = "00".repeat(31) + "14";
  const qWord = qHandleHex.replace(/^0x/i, "").padStart(64, "0");
  const lWord = limitHandleHex.replace(/^0x/i, "").padStart(64, "0");
  const proofOffset = "00".repeat(31) + "a0";
  return `0x${selector}${ladderId}${maxBatchId}${qWord}${lWord}${proofOffset}`;
}

function runSelfTests() {
  // 1. Tie-break parity with Clearing.sol: plateau where k=16 & k=17 both yield T=300 must pick HIGHEST tick k*=17
  const tieOrders = [
    { side: "buy", lots: 200, level: 17 },
    { side: "buy", lots: 100, level: 17 },
    { side: "buy", lots: 100, level: 17 }, // D[17]=400, D[16]=500
    { side: "buy", lots: 100, level: 16 },
    { side: "sell", lots: 100, level: 15 },
    { side: "sell", lots: 100, level: 15 },
    { side: "sell", lots: 100, level: 15 }, // S[15..18]=300
  ];
  const tiePub = clearBatchExact(tieOrders);
  assert.equal(tiePub.ok, true);
  assert.equal(tiePub.T, 300);
  assert.equal(tiePub.k, 17, "Clearing.sol tie-break must pick highest feasible tick (17, not 15/16)");
  assert.equal(tiePub.buyersRationed, true);

  // 2. Exact Chain-97 Batch #20 & #22 public attacker bounds (assuming external buy filled)
  const b20 = inferExternalBuyFeasibleSet({
    ok: true,
    k: 15,
    T: 2623,
    buyersRationed: false,
    A_p: 2168,
    A_lvl: 4550,
  });
  assert.equal(b20.minQ, 1);
  assert.equal(b20.maxQ, 2523, "Batch #20 max bound must be T - 100 = 2523");

  const b22 = inferExternalBuyFeasibleSet({
    ok: true,
    k: 17,
    T: 1387,
    buyersRationed: false,
    A_p: 1095,
    A_lvl: 2686,
  });
  assert.equal(b22.minQ, 1);
  assert.equal(b22.maxQ, 1337, "Batch #22 max bound must be T - 50 = 1337");

  // 3. Combined (A_p, A_lvl - A_p) narrow-candidate edge case: (k=19, A_p=75, A_lvl=1617) -> exact {75, 1542}
  const edge = inferExternalBuyFeasibleSet({
    ok: true,
    k: 19,
    T: 1617,
    buyersRationed: true,
    A_p: 75,
    A_lvl: 1617,
  });
  assert.deepEqual(edge.intervals, [
    [75, 75],
    [1542, 1542],
  ]);
  assert.equal(edge.candidateCount, 2, "Must identify exact 2-candidate set {75, 1542}");

  // 4. Calldata input-handle reuse detector: passes on unique handles, MUST FAIL on intentional reuse
  const cdA1 = makeFakeSubmitCalldata("0x" + "aa".repeat(32), "0x" + "ab".repeat(32));
  const cdB1 = makeFakeSubmitCalldata("0x" + "bb".repeat(32), "0x" + "bc".repeat(32));
  const cleanCheck = checkCalldataInputHandleReuse([cdA1], [cdB1]);
  assert.equal(cleanCheck.ok, true);
  assert.equal(cleanCheck.reusedHandles.length, 0);

  const cdReused = makeFakeSubmitCalldata("0x" + "aa".repeat(32), "0x" + "cc".repeat(32));
  const reuseCheck = checkCalldataInputHandleReuse([cdA1], [cdReused]);
  assert.equal(reuseCheck.ok, false, "Intentional raw calldata handle reuse MUST fail check");
  assert.equal(reuseCheck.reusedHandles.length, 1);
  console.log(
    "[Self-Tests PASS] Clearing.sol tie-break (highest tick), Batch #20=[1,2523], Batch #22=[1,1337], (k=19,A_p=75,A_lvl=1617)->2 candidates, calldata handle-reuse detector (negative reuse caught)",
  );
}

runSelfTests();

const N = Number(process.argv[2] || "50");

// 1. Reproduce v5 static flaw on Batch #9
const v5Orders = [
  { side: "buy", lots: 50, level: 19 }, // external order #17
  { side: "buy", lots: 80, level: 17 },
  { side: "buy", lots: 90, level: 16 },
  { side: "sell", lots: 80, level: 15 },
  { side: "sell", lots: 90, level: 16 },
  { side: "sell", lots: 100, level: 17 },
];
const v5Pub = clearBatchExact(v5Orders);
const v5Extracted = v5Pub.A_p - 80;
console.log(
  `[v5 Baseline Batch #9] pub=(k*=${v5Pub.k}, T=${v5Pub.T}, A_p=${v5Pub.A_p}, A_lvl=${v5Pub.A_lvl}) -> A_p - 80 = ${v5Extracted} (EXACT LEAK: ${v5Extracted === 50})`,
);

// 2. Offline Monte Carlo simulation across N v6 CSPRNG batches (external BUY 25..799 lots @ L19/L20)
let settledCount = 0;
let filledCount = 0;
let exactUniqueHits = 0;
let narrowLe2Hits = 0;
let minCandidateCount = Infinity;
let sumCandidateCount = 0;

for (let i = 0; i < N; i++) {
  const extLots = randomInt(25, 800);
  const extLevel = pick([19, 20]);
  const buyLots = drawBoundedSideLots();
  const sellLots = drawBoundedSideLots();
  const orders = [
    { side: "buy", lots: extLots, level: extLevel },
    { side: "buy", lots: buyLots[0], level: pick([19, 20, 21]) },
    { side: "buy", lots: buyLots[1], level: pick([16, 17, 18]) },
    { side: "sell", lots: sellLots[0], level: pick([12, 13, 14]) },
    { side: "sell", lots: sellLots[1], level: pick([15, 16]) },
    { side: "sell", lots: sellLots[2], level: pick([16, 17, 18]) },
  ];
  const pub = clearBatchExact(orders);
  if (!pub.ok) continue;
  settledCount += 1;
  if (extLevel < pub.k) continue; // assumption: external order filled (L_ext >= k*)
  filledCount += 1;

  const res = inferExternalBuyFeasibleSet(pub, DEMO_BUY_TICK_SUPPORTS_2);
  if (res.candidateCount === 1) exactUniqueHits += 1;
  if (res.candidateCount <= 2) narrowLe2Hits += 1;
  if (res.candidateCount < minCandidateCount) minCandidateCount = res.candidateCount;
  sumCandidateCount += res.candidateCount;
}

const denom = Math.max(1, filledCount);
const narrowPct = ((narrowLe2Hits / denom) * 100).toFixed(2);
const exactPct = ((exactUniqueHits / denom) * 100).toFixed(2);
const avgCandidates = Math.round(sumCandidateCount / denom);
console.log(
  `[v6 Dynamic CSPRNG Offline Simulation] N=${N} batches: settled=${settledCount}/${N}, filled=${filledCount}/${N}, exact_unique(1)=${exactUniqueHits}/${filledCount} (${exactPct}%), narrow_candidates(<=2)=${narrowLe2Hits}/${filledCount} (${narrowPct}%), min_candidates=${minCandidateCount}, avg_candidates=${avgCandidates}`,
);

if (settledCount !== N || exactUniqueHits / denom > 0.05) {
  process.exit(1);
}
