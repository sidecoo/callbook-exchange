# Third-Party `fhevm-lint` v1.0.0 Issue: 3 False Positives on `@fhevm/solidity@0.14.9` Multi-Chain & ERC-7984 Contracts

- **Opened Issue**: [`0xE1337/fhevm-skill#1`](https://github.com/0xE1337/fhevm-skill/issues/1) (third-party `fhevm-lint` community skill repository)
- **Title**: `bug(fhevm-lint): false positives on ZamaMultiChainConfig (R-007), ERC-7984 interfaces (R-006), and ephemeral/helper-granted handles (R-002)`
- **Discovered While Building**: [Callbook Exchange](https://github.com/sidecoo/callbook-exchange) (`@fhevm/solidity@0.14.9`, OpenZeppelin `confidential-contracts@0.5.3`, Solidity `0.8.27`, BSC Testnet Chain 97)

---

## Summary

While running `fhevm-lint v1.0.0` against production `@fhevm/solidity@0.14.9` + OpenZeppelin ERC-7984 (`v0.5.3`) contracts targeting BNB Smart Chain (Chain 97 / Chain 56), the linter emitted **3 systematic false positives** on valid, Sourcify-verified contracts. None of the flagged lines represent real FHEVM vulnerabilities, and fixing them in the rule engine will prevent multi-chain BNB/Ethereum fhEVM developers from having to disable lint checks or weaken their code.

---

## False Positive 1 — `R-007` rejects `@fhevm/solidity@0.14.9` `ZamaMultiChainConfig`

### Minimal Reproduction

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

contract MultiChainExample is ZamaMultiChainConfig {
    euint64 public value;

    function set(uint64 x) external {
        value = FHE.asEuint64(x);
        FHE.allowThis(value);
    }
}
```

### Actual Behavior (`fhevm-lint v1.0.0`)

`R-007 (ERROR)` flags `MultiChainExample` as missing a Zama coprocessor configuration inheritance because its regex only matches legacy `ZamaEthereumConfig` / `SepoliaConfig`.

### Expected Behavior

`ZamaMultiChainConfig` (introduced in `@fhevm/solidity@0.14.x` for multi-chain deployments including Ethereum, Sepolia, BSC Testnet 97, and BSC Mainnet 56) installs the exact coprocessor configuration via `ZamaConfig.getCoprocessorConfig()` and implements `confidentialProtocolId()`. `R-007` should recognize `ZamaMultiChainConfig` (and direct inheritance chains thereof) as valid.

---

## False Positive 2 — `R-006` flags Solidity `interface` declarations for ERC-7984 inter-contract calls

### Minimal Reproduction

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

interface IConfidentialToken {
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}
```

### Actual Behavior (`fhevm-lint v1.0.0`)

`R-006 (ERROR)` flags both `confidentialTransferFrom` and `confidentialTransfer` inside `interface IConfidentialToken` for accepting raw `euint64` instead of `externalEuint64` + `bytes calldata proof`.

### Expected Behavior

1. Solidity `interface` blocks define ABI call surfaces, not EOA entry points; OpenZeppelin's standard ERC-7984 (`IERC7984`) explicitly specifies `confidentialTransfer(address, euint64)` and `confidentialTransferFrom(address, address, euint64)` for **contract-to-contract** transfers where the caller grants transient ACL (`FHE.allowTransient(amount, token)`).
2. `R-006` should scope raw-ciphertext parameter checks to `contract` / `abstract contract` definitions (excluding `interface` and `library` blocks), or explicitly exempt standard ERC-7984 inter-contract transfer signatures when paired with `FHE.isSenderAllowed`.

---

## False Positive 3 — `R-002` warns on ephemeral memory intermediates and helper-synced storage handles

### Minimal Reproduction

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, ebool} from "@fhevm/solidity/lib/FHE.sol";

library MuxAndSyncExample {
    struct Receipt {
        address owner;
        euint64 payment;
        euint64 refund;
    }

    // (a) Purely ephemeral memory tree array — never persisted to storage
    function pickTwo(uint64 p0, uint64 p1, ebool bit) internal returns (euint64) {
        euint64[1] memory lv;
        lv[0] = FHE.select(bit, FHE.asEuint64(p1), FHE.asEuint64(p0));
        return lv[0];
    }

    // (b) Storage handles granted ACL in an immediate private helper
    function settle(Receipt storage r, euint64 escrow, euint64 fill, uint64 price) internal {
        r.payment = FHE.mul(fill, price);
        r.refund = FHE.sub(escrow, r.payment);
        _sync(r);
    }

    function _sync(Receipt storage r) private {
        FHE.allowThis(r.payment);
        FHE.allowThis(r.refund);
        FHE.allow(r.payment, r.owner);
        FHE.allow(r.refund, r.owner);
    }
}
```

### Actual Behavior (`fhevm-lint v1.0.0`)

`R-002 (WARN)` reports missing `FHE.allowThis()` on `lv[0]` (ephemeral memory local) and on `r.payment` / `r.refund` (because `FHE.allowThis` is called inside `_sync(r)` rather than lexically inside `settle()`).

### Expected Behavior

1. Local memory arrays/scalars that are never written to storage and only consumed within the same transaction do not require persistent `FHE.allowThis()` (calling `FHE.allowThis()` on every intermediate loop element would waste significant HCU and gas).
2. Before warning on a storage field assignment (`r.payment = FHE....`), check whether the same contract/library grants `FHE.allowThis(r.payment)` in a called helper within the same file.

---

## Suggested Fix & Reference Implementation

In Callbook Exchange we implemented a zero-dependency 12-rule checker ([`contracts/script/fhevm-lint.mjs`](../contracts/script/fhevm-lint.mjs)) that tracks declaration blocks (`contract` vs `interface` vs `library`) and recognizes `ZamaMultiChainConfig` cleanly:

- **R-007**: Accept `ZamaMultiChainConfig`, `ZamaEthereumConfig`, `SepoliaConfig`, and inherited base contracts that declare one of them.
- **R-006**: Parse enclosing declaration kind and skip `interface` and `library` blocks when flagging raw `euint*` parameters.
- **R-002**: Restrict missing-`allowThis` warnings to storage-slot assignments whose handle is not passed to `FHE.allowThis()` anywhere in the same contract/library.

Happy to open a PR against the linter repository with unit test fixtures for all 3 minimal reproductions above.
