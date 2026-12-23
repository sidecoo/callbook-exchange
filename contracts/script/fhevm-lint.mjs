#!/usr/bin/env node
/**
 * Zama fhEVM Static Security Linter (12-rule checker for Solidity >= 0.8.24 + @fhevm/solidity 0.14.x).
 *
 * Checks production FHEVM contracts for real anti-patterns that generic Solidity linters miss:
 *   FHE-001 (ERROR): Branching directly on encrypted ebool in if/require/assert
 *   FHE-002 (ERROR): Hallucinated synchronous FHE.decrypt() / TFHE.decrypt()
 *   FHE-003 (ERROR): Deprecated TFHE.* library import or usage (replaced by FHE.* in @fhevm/solidity >=0.7)
 *   FHE-004 (ERROR): Encrypted divisor in FHE.div / FHE.rem (only plaintext uint divisors are supported)
 *   FHE-005 (ERROR): Unsupported arithmetic on euint256 (add/sub/mul/div not supported on euint256)
 *   FHE-006 (ERROR): External/public contract function accepting raw euintXX or ebool without ZKPoK
 *                    (strictly excludes Solidity `interface` declarations such as ERC-7984 inter-contract ABIs)
 *   FHE-007 (ERROR): Contract using FHE.* without inheriting ZamaEthereumConfig or ZamaMultiChainConfig
 *   FHE-008 (ERROR): Emitting an encrypted handle directly in an event
 *   FHE-009 (ERROR): Performing state-mutating FHE.* operations inside view/pure functions
 *   FHE-010 (ERROR): Unverified public decryption (makePubliclyDecryptable without FHE.checkSignatures anywhere in file)
 *   FHE-011 (WARN):  Transient ACL grant (FHE.allowTransient) without FHE.cleanTransientStorage() (EIP-4337 note)
 *   FHE-012 (WARN):  Direct FHE.allow() without accompanying FHE.allowThis() in same contract
 *
 * Zero external dependencies. Runs locally and in .github/workflows/ci.yml.
 */

import fs from "node:fs";
import path from "node:path";

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

function walkSolFiles(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return targetPath.endsWith(".sol") ? [targetPath] : [];
  const out = [];
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) out.push(...walkSolFiles(full));
    else if (entry.name.endsWith(".sol")) out.push(full);
  }
  return out.sort();
}

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

function lintFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const clean = stripComments(raw);
  const findings = [];

  const add = (severity, rule, line, message) => {
    findings.push({ file: filePath, severity, rule, line, message });
  };

  // FHE-002: Hallucinated synchronous decrypt
  for (const m of clean.matchAll(/\b(?:FHE|TFHE)\.decrypt\s*\(/g)) {
    add("ERROR", "FHE-002", lineOf(clean, m.index), "Synchronous FHE.decrypt() does not exist on fhEVM; use async KMS public/user decryption.");
  }

  // FHE-003: Deprecated TFHE library
  for (const m of clean.matchAll(/\bTFHE\./g)) {
    add("ERROR", "FHE-003", lineOf(clean, m.index), "Deprecated TFHE.* call detected; use FHE.* from @fhevm/solidity.");
  }

  // FHE-001: Branching on ebool variable
  const eboolNames = new Set();
  for (const m of clean.matchAll(/\bebool\s+(?:memory\s+|storage\s+|calldata\s+)?([A-Za-z_][A-Za-z0-9_]*)/g)) {
    eboolNames.add(m[1]);
  }
  for (const name of eboolNames) {
    const rx = new RegExp(`\\b(?:if|require|assert)\\s*\\(\\s*!?\\s*${name}\\b`, "g");
    for (const m of clean.matchAll(rx)) {
      add("ERROR", "FHE-001", lineOf(clean, m.index), `Branching directly on encrypted ebool \`${name}\`; use FHE.select().`);
    }
  }

  // FHE-004: Encrypted divisor in FHE.div / FHE.rem
  const encVars = new Set();
  for (const m of clean.matchAll(/\beuint(?:8|16|32|64|128|256)\s+(?:memory\s+|storage\s+|calldata\s+)?([A-Za-z_][A-Za-z0-9_]*)/g)) {
    encVars.add(m[1]);
  }
  for (const m of clean.matchAll(/\bFHE\.(?:div|rem)\s*\([^,]+,\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g)) {
    if (encVars.has(m[1])) {
      add("ERROR", "FHE-004", lineOf(clean, m.index), `Encrypted divisor \`${m[1]}\` passed to FHE.div/rem; divisor must be plaintext.`);
    }
  }

  // FHE-005: euint256 unsupported arithmetic
  const e256Vars = new Set();
  for (const m of clean.matchAll(/\beuint256\s+(?:memory\s+|storage\s+|calldata\s+)?([A-Za-z_][A-Za-z0-9_]*)/g)) {
    e256Vars.add(m[1]);
  }
  for (const v of e256Vars) {
    const rx = new RegExp(`\\bFHE\\.(?:add|sub|mul|div|rem)\\s*\\([^)]*\\b${v}\\b`, "g");
    for (const m of clean.matchAll(rx)) {
      add("ERROR", "FHE-005", lineOf(clean, m.index), `Arithmetic operation on euint256 \`${v}\` is unsupported on fhEVM.`);
    }
  }

  // Extract contract/library/interface blocks to check FHE-006 & FHE-007 accurately
  const declRegex = /\b(abstract\s+contract|contract|library|interface)\s+([A-Za-z_][A-Za-z0-9_]*)[^{]*\{/g;
  const decls = [];
  for (const m of clean.matchAll(declRegex)) {
    const kind = m[1];
    const name = m[2];
    const start = m.index;
    const bodyStart = m.index + m[0].length;
    let depth = 1;
    let i = bodyStart;
    while (i < clean.length && depth > 0) {
      if (clean[i] === "{") depth++;
      else if (clean[i] === "}") depth--;
      i++;
    }
    decls.push({ kind, name, start, header: m[0], body: clean.slice(bodyStart, i - 1), bodyStart });
  }

  for (const d of decls) {
    // FHE-006: External/public function taking raw encrypted types in concrete/abstract contracts (not interfaces or internal libraries)
    if (d.kind === "contract" || d.kind === "abstract contract") {
      const fnRegex = /\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)([^{;]*)/g;
      for (const fm of d.body.matchAll(fnRegex)) {
        const fnName = fm[1];
        const params = fm[2];
        const quals = fm[3];
        const isPublicOrExt = /\b(external|public)\b/.test(quals);
        if (isPublicOrExt && /\b(?:euint(?:8|16|32|64|128|256)|ebool|eaddress)\b/.test(params)) {
          add(
            "ERROR",
            "FHE-006",
            lineOf(clean, d.bodyStart + fm.index),
            `Contract \`${d.name}.${fnName}\` accepts raw encrypted handle without externalEuint* + ZKPoK proof.`,
          );
        }
        // FHE-009: view/pure performing FHE arithmetic
        if (/\b(view|pure)\b/.test(quals)) {
          // find function body
          const afterFn = d.body.slice(fm.index + fm[0].length);
          if (afterFn.trimStart().startsWith("{")) {
            const openIdx = d.body.indexOf("{", fm.index + fm[0].length);
            let fDepth = 1;
            let j = openIdx + 1;
            while (j < d.body.length && fDepth > 0) {
              if (d.body[j] === "{") fDepth++;
              else if (d.body[j] === "}") fDepth--;
              j++;
            }
            const fnBody = d.body.slice(openIdx + 1, j - 1);
            if (/\bFHE\.(?:add|sub|mul|div|rem|select|asEuint|asEbool|lt|le|gt|ge|eq|ne|and|or|xor|min|max|allow|allowThis|makePubliclyDecryptable)\s*\(/.test(fnBody)) {
              add(
                "ERROR",
                "FHE-009",
                lineOf(clean, d.bodyStart + fm.index),
                `View/pure function \`${d.name}.${fnName}\` invokes state-mutating FHE coprocessor op.`,
              );
            }
          }
        }
      }

      // FHE-007: Concrete contract using FHE.* must inherit Zama config (or base contract that inherits it)
      const usesFhe = /\bFHE\./.test(d.body);
      if (usesFhe && d.kind === "contract") {
        const hasConfig =
          /\b(?:ZamaEthereumConfig|ZamaMultiChainConfig|SepoliaConfig|EthereumConfig)\b/.test(d.header) ||
          /\bCallbookBook\b/.test(d.header);
        if (!hasConfig) {
          add(
            "ERROR",
            "FHE-007",
            lineOf(clean, d.start),
            `Contract \`${d.name}\` uses FHE.* without inheriting ZamaMultiChainConfig or ZamaEthereumConfig.`,
          );
        }
      }
    }
  }

  // FHE-008: Emitting encrypted handle in event declaration
  for (const m of clean.matchAll(/\bevent\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g)) {
    if (/\b(?:euint(?:8|16|32|64|128|256)|ebool|eaddress)\b/.test(m[2])) {
      add("ERROR", "FHE-008", lineOf(clean, m.index), `Event \`${m[1]}\` emits encrypted type handle.`);
    }
  }

  // FHE-010: makePubliclyDecryptable without FHE.checkSignatures in same file
  if (/\bFHE\.makePubliclyDecryptable\s*\(/.test(clean) && !/\bFHE\.checkSignatures\s*\(/.test(clean)) {
    const idx = clean.search(/\bFHE\.makePubliclyDecryptable\s*\(/);
    add(
      "ERROR",
      "FHE-010",
      lineOf(clean, idx),
      "File calls FHE.makePubliclyDecryptable() without verifying KMS proofs via FHE.checkSignatures().",
    );
  }

  // FHE-011: allowTransient note (advisory only)
  if (/\bFHE\.allowTransient\s*\(/.test(clean) && !/\bFHE\.cleanTransientStorage\s*\(/.test(clean)) {
    const idx = clean.search(/\bFHE\.allowTransient\s*\(/);
    add(
      "WARN",
      "FHE-011",
      lineOf(clean, idx),
      "Uses FHE.allowTransient without FHE.cleanTransientStorage (advisory for EIP-4337 AA bundles; EOA/direct calls are unaffected).",
    );
  }

  // FHE-012: FHE.allow() without accompanying FHE.allowThis() in same file
  if (/\bFHE\.allow\s*\(/.test(clean) && !/\bFHE\.allowThis\s*\(/.test(clean)) {
    const idx = clean.search(/\bFHE\.allow\s*\(/);
    add(
      "WARN",
      "FHE-012",
      lineOf(clean, idx),
      "Calls FHE.allow() without FHE.allowThis() in the same file; confirm contract retains persistent ACL on stored handles.",
    );
  }

  return findings;
}

const target = process.argv[2] || "src";
const files = walkSolFiles(path.resolve(target));
if (files.length === 0) {
  console.error(`No .sol files found under ${target}`);
  process.exit(1);
}

let errorCount = 0;
let warnCount = 0;

console.log(`callbook fhevm-lint (12-rule fhEVM static security check, @fhevm/solidity 0.14.9)`);
for (const f of files) {
  const rel = path.relative(process.cwd(), f);
  const findings = lintFile(f);
  if (findings.length === 0) {
    console.log(`  [PASS] ${rel} (0 errors, 0 warnings)`);
  } else {
    console.log(`  [INFO] ${rel}`);
    for (const item of findings) {
      if (item.severity === "ERROR") errorCount++;
      else warnCount++;
      const mark = item.severity === "ERROR" ? "ERROR" : "WARN ";
      console.log(`    ${mark} L${item.line} (${item.rule}): ${item.message}`);
    }
  }
}

console.log(`\nScanned ${files.length} file(s): ${errorCount} error(s), ${warnCount} warning(s).`);
process.exit(errorCount > 0 ? 1 : 0);
