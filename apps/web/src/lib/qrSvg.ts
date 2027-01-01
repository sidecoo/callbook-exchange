/**
 * Minimal, zero-dependency ISO/IEC 18004 Byte-Mode QR Code encoder (Versions 1–8, ECC Level M).
 * Renders crisp offline SVG markup with an explicit 4-module light quiet zone so smartphone cameras
 * scan reliably even when embedded inside dark-mode trading terminals (100% CSP safe, zero network calls).
 */

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignment: readonly number[];
}

// ISO/IEC 18004 Error Correction Level M parameters for Versions 1–8 (Byte mode capacity up to 152 UTF-8 bytes)
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, blocks: 1, alignment: [] },
  { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, blocks: 1, alignment: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, blocks: 1, alignment: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, blocks: 2, alignment: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, blocks: 2, alignment: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, blocks: 4, alignment: [6, 34] },
  { version: 7, size: 45, dataCodewords: 124, ecPerBlock: 18, blocks: 4, alignment: [6, 22, 38] },
  { version: 8, size: 49, dataCodewords: 154, ecPerBlock: 22, blocks: 4, alignment: [6, 24, 42] },
];

// GF(256) exp/log tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100) + 8-bit character count (for versions 1-9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const totalBits = spec.dataCodewords * 8;
  const terminator = Math.min(4, totalBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.dataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    out[byteIdx++] = val;
  }

  const pads = [0xec, 0x11];
  let padToggle = 0;
  while (byteIdx < spec.dataCodewords) {
    out[byteIdx++] = pads[padToggle];
    padToggle ^= 1;
  }
  return out;
}

function buildFinalCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const shortBlockLen = Math.floor(spec.dataCodewords / spec.blocks);
  const longBlockCount = spec.dataCodewords % spec.blocks;
  const shortBlockCount = spec.blocks - longBlockCount;

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.blocks; b++) {
    const len = shortBlockLen + (b >= shortBlockCount ? 1 : 0);
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }

  const maxDataLen = shortBlockLen + (longBlockCount > 0 ? 1 : 0);
  const out = new Uint8Array(spec.dataCodewords + spec.blocks * spec.ecPerBlock);
  let idx = 0;
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      if (i < dataBlocks[b].length) out[idx++] = dataBlocks[b][i];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      out[idx++] = ecBlocks[b][i];
    }
  }
  return out;
}

function formatBitsForMask(mask: number): number {
  // ECC Level M = 00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  const gen = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  const gen = 0x1f25;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(grid: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: adjacent runs >= 5
  for (let r = 0; r < size; r++) {
    let runColor = -1;
    let runLen = 0;
    for (let c = 0; c < size; c++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = -1;
    let runLen = 0;
    for (let r = 0; r < size; r++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r * size + c];
      if (
        v === grid[r * size + c + 1] &&
        v === grid[(r + 1) * size + c] &&
        v === grid[(r + 1) * size + c + 1]
      ) {
        score += 3;
      }
    }
  }
  return score;
}

export interface QrMatrix {
  version: number;
  size: number;
  modules: Uint8Array; // row-major 0/1
}

export function generateQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => bytes.length + 2 <= s.dataCodewords);
  if (!spec) {
    throw new Error(`QR payload exceeds Version 8-M capacity (${bytes.length} bytes).`);
  }

  const size = spec.size;
  const reserved = new Uint8Array(size * size);
  const base = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    reserved[r * size + c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  for (const ar of spec.alignment) {
    for (const ac of spec.alignment) {
      if (reserved[ar * size + ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Reserve format info areas + dark module
  for (let i = 0; i < 9; i++) {
    if (!reserved[8 * size + i]) reserved[8 * size + i] = 1;
    if (!reserved[i * size + 8]) reserved[i * size + 8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8 * size + i] = 1;
    reserved[i * size + 8] = 1;
  }
  setFn(size - 8, 8, true); // Dark module

  // Version info (versions >= 7)
  if (spec.version >= 7) {
    const vBits = versionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFn(r, c, bit);
      setFn(c, r, bit);
    }
  }

  // Encode codewords
  const data = encodeDataCodewords(bytes, spec);
  const codewords = buildFinalCodewords(data, spec);

  // Place data bits in zigzag columns
  const placed = new Uint8Array(base);
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol -= 1; // skip vertical timing column
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (reserved[r * size + c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        placed[r * size + c] = bit;
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 masks and pick lowest penalty
  let bestGrid = placed;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(placed);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    // Write format info
    const fmt = formatBitsForMask(mask);
    for (let i = 0; i < 6; i++) {
      const b = (fmt >>> i) & 1;
      candidate[i * size + 8] = b;
      candidate[8 * size + (size - 1 - i)] = b;
    }
    candidate[7 * size + 8] = (fmt >>> 6) & 1;
    candidate[8 * size + 8] = (fmt >>> 7) & 1;
    candidate[8 * size + 7] = (fmt >>> 8) & 1;
    candidate[8 * size + (size - 7)] = (fmt >>> 6) & 1;
    candidate[8 * size + (size - 8)] = (fmt >>> 7) & 1;
    candidate[(size - 7) * size + 8] = (fmt >>> 8) & 1;
    for (let i = 9; i < 15; i++) {
      const b = (fmt >>> i) & 1;
      candidate[8 * size + (14 - i)] = b;
      candidate[(size - 15 + i) * size + 8] = b;
    }

    const score = penaltyScore(candidate, size);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestGrid = candidate;
    }
  }

  return { version: spec.version, size, modules: bestGrid };
}

/**
 * Generates an inline SVG path string + viewBox dimensions for a scannable offline QR code.
 */
export function buildQrSvgData(text: string, quietZone = 4): {
  version: number;
  size: number;
  viewBoxSize: number;
  pathD: string;
} {
  const { version, size, modules } = generateQrMatrix(text);
  const viewBoxSize = size + quietZone * 2;
  const segments: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r * size + c] === 1) {
        segments.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return {
    version,
    size,
    viewBoxSize,
    pathD: segments.join(""),
  };
}
