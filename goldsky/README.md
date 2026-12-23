# Goldsky Institutional Reconciliation Package (`zama.decrypted_transfers`)

> **Honest Status**: This directory contains a **deployment-ready** Goldsky Turbo Pipeline v1.0.0 configuration package targeting Callbook Exchange's live Chain-97 contracts (`start_at: 149224316`). No hosted Goldsky stream is left running continuously on testnet; institutions deploy it into their own Goldsky project with their own zero-fund compliance delegate key.

## Why Two Complementary Compliance Paths?

Callbook Exchange supports **both** granular per-order disclosure and contract-scoped institutional streaming reconciliation so treasuries never have to trade security, privacy, or compliance against one another:

| Dimension | Per-Order `TwoSidedMarket.disclose(orderId, viewer)` | Contract-Scoped `IACL.delegateForUserDecryption(...)` + Goldsky |
| --- | --- | --- |
| **Scope** | Single `orderId` (8 receipt handles only) | All ERC-7984 handles readable by the delegator on that token contract |
| **Revocability & TTL** | Permanent `FHE.allow` (max 3 viewers per order) | **Time-bounded (`uint64 expirationDate`) & revocable anytime** via `revokeDelegationForUserDecryption` |
| **Fund Custody Risk** | Zero (read-only ACL) | Zero (delegate key holds 0 BNB / 0 tokens; cannot move funds) |
| **Best Use Case** | Sharing 1 specific execution receipt with a counterparty, LP, or human owner of an AI agent | Continuous back-office accounting, tax sub-ledger, and SIEM compliance streaming |

> **Scope Reminder (Zama ACL Spec)**: `IACL.delegateForUserDecryption(delegate, tokenContract, expirationDate)` grants the delegate decryption rights across **all** ciphertext handles belonging to the delegator on `tokenContract` until `expirationDate` or revocation. Use `TwoSidedMarket.disclose()` when you want strict single-order isolation.

## Quickstart Deployment

```bash
# 1. Store a dedicated zero-fund delegate private key in Goldsky Turbo Secrets
goldsky secret create --name CALLBOOK_DELEGATE_PRIVATE_KEY \
  --value '{"type":"turbo","value":"0x<ZERO_FUND_DELEGATE_PRIVATE_KEY>"}'

# 2. Authorize the delegate address on BNB_ACL_HOST (0x9Adac873Ae2f737AF011f0778305Cff0B220ac36)
#    for cUSDCMock (0xbD87...9e78) and/or cWBNB (0xA4F5...31D4), either via the
#    Revocable Auditor Delegation panel in https://callbook.sidecoo.com or cast:
cast send 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36 \
  "delegateForUserDecryption(address,address,uint64)" \
  <DELEGATE_ADDRESS> 0xbD875FBC6048461f703691793049Da082CeF9e78 <UNIX_EXPIRY> \
  --rpc-url https://bsc-testnet-rpc.publicnode.com

# 3. Validate & apply the Turbo Pipeline
goldsky turbo apply goldsky/pipeline.yaml
```

## Joining Decrypted Transfers with `TwoSidedMarket` Settlement Events

Once the PostgreSQL sink (`callbook_reconciliation.decrypted_erc7984_transfers`) is active, back-office systems join each decrypted transfer on `transaction_hash` against indexed `TwoSidedMarket` events (`Submitted`, `Settled`, `Claimed`, `Refunded`):

```sql
-- Reconcile per-order escrow inflows vs. batch settlement/refund outflows (zero-dust check)
SELECT
  t.block_number,
  t.transaction_hash,
  t.asset_symbol,
  t.flow_direction,
  t.from_address,
  t.to_address,
  t.clear_amount_raw,
  CASE
    WHEN t.asset_symbol = 'cUSDCMock' THEN ROUND(t.clear_amount_raw::numeric / 1e6, 6)
    WHEN t.asset_symbol = 'cWBNB'     THEN ROUND(t.clear_amount_raw::numeric / 1e6, 6)
  END AS clear_amount_display,
  t.decryption_status
FROM callbook_reconciliation.decrypted_erc7984_transfers t
WHERE t.decryption_status = 'success'
ORDER BY t.block_number DESC, t.id ASC;
```

Transfers belonging to traders who have **not** delegated to your compliance key still stream with `clear_amount_raw = NULL` and a populated `decryption_error`, proving strict cryptographic isolation across unrelated market participants.
