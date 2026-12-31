// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {State, Result} from "./Clearing.sol";
import {Receipt} from "./Orders.sol";

interface ICallbookMarketRead {
    function info(uint64 id)
        external
        view
        returns (State state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor);
    function prices(uint64 id) external view returns (uint64[] memory);
    function result(uint64 id) external view returns (Result memory);
    function receipt(uint256 id) external view returns (Receipt memory);
}

/// @title CallbookComplianceAttester
/// @notice Zero-redeploy, admin-free plugin contract bound to a single immutable TwoSidedMarket
///         that issues 1-bit confidential compliance & best-execution attestations over settled orders.
///         Traders grant this contract read access to a single order via TwoSidedMarket.disclose(orderId, attester),
///         then mint a 1-bit ebool attestation authorized exclusively to a designated verifier.
///         The verifier can decrypt the 1-bit ebool result without ever gaining ACL access to the
///         order's underlying size (q), limit price (L), fill, escrow, payment, or refund.
contract CallbookComplianceAttester is ZamaMultiChainConfig, ReentrancyGuardTransient {
    uint8 public constant KIND_BEST_EXECUTION = 1;
    uint8 public constant KIND_FILL_AT_LEAST = 2;

    address public immutable MARKET;

    struct Attestation {
        address market;
        uint256 orderId;
        uint64 batchId;
        address owner;
        address verifier;
        uint8 kind;
        uint64 threshold;
        uint64 clearingPrice;
        uint64 issuedAtBlock;
        ebool passed;
    }

    struct AttestationView {
        address market;
        uint256 orderId;
        uint64 batchId;
        address owner;
        address verifier;
        uint8 kind;
        uint64 threshold;
        uint64 clearingPrice;
        uint64 issuedAtBlock;
        bytes32 passedHandle;
    }

    uint256 public totalAttestations;
    mapping(bytes32 => Attestation) internal attestations;

    error InvalidMarket();
    error InvalidVerifier();
    error NotOrderOwner();
    error OrderNotClaimed();
    error BatchNotSettled();
    error NotDisclosedToAttester();

    event Attested(
        bytes32 indexed attestationId,
        address indexed market,
        uint256 indexed orderId,
        address owner,
        address verifier,
        uint8 kind,
        uint64 threshold,
        uint64 clearingPrice
    );

    constructor(address market_) {
        if (market_ == address(0) || market_.code.length == 0) revert InvalidMarket();
        MARKET = market_;
    }

    /// @notice Proves in FHE that a settled, claimed order received a non-zero fill at a clearing
    ///         price strictly better than the trader's encrypted limit price (buy: limit > k*; sell: limit < k*),
    ///         without revealing the limit price or order size to `verifier`.
    function proveBestExecution(address market, uint256 orderId, address verifier)
        external
        nonReentrant
        returns (bytes32 attestationId)
    {
        (Receipt memory r, Result memory res, uint64 clearingPrice) = _loadSettledOrder(market, orderId, verifier);
        if (!FHE.isAllowed(r.fill, address(this)) || !FHE.isAllowed(r.limit, address(this))) {
            revert NotDisclosedToAttester();
        }

        ebool filled = FHE.gt(r.fill, uint64(0));
        ebool strictlyImproved = r.buy ? FHE.gt(r.limit, res.k) : FHE.lt(r.limit, res.k);
        ebool passed = FHE.and(filled, strictlyImproved);

        attestationId = _store(market, orderId, r.batch, verifier, KIND_BEST_EXECUTION, 0, clearingPrice, passed);
    }

    /// @notice Proves in FHE that a settled, claimed order filled at least `minLots` base lots,
    ///         without revealing the exact fill, limit price, or escrow to `verifier`.
    function proveFillAtLeast(address market, uint256 orderId, uint64 minLots, address verifier)
        external
        nonReentrant
        returns (bytes32 attestationId)
    {
        (Receipt memory r,, uint64 clearingPrice) = _loadSettledOrder(market, orderId, verifier);
        if (!FHE.isAllowed(r.fill, address(this))) revert NotDisclosedToAttester();

        ebool passed = FHE.ge(r.fill, minLots);

        attestationId = _store(market, orderId, r.batch, verifier, KIND_FILL_AT_LEAST, minLots, clearingPrice, passed);
    }

    function getAttestation(bytes32 attestationId) external view returns (AttestationView memory v) {
        Attestation storage a = attestations[attestationId];
        v = AttestationView({
            market: a.market,
            orderId: a.orderId,
            batchId: a.batchId,
            owner: a.owner,
            verifier: a.verifier,
            kind: a.kind,
            threshold: a.threshold,
            clearingPrice: a.clearingPrice,
            issuedAtBlock: a.issuedAtBlock,
            passedHandle: ebool.unwrap(a.passed)
        });
    }

    function attestationHandle(bytes32 attestationId) external view returns (bytes32) {
        return ebool.unwrap(attestations[attestationId].passed);
    }

    function _loadSettledOrder(address market, uint256 orderId, address verifier)
        private
        view
        returns (Receipt memory r, Result memory res, uint64 clearingPrice)
    {
        if (market != MARKET) revert InvalidMarket();
        if (verifier == address(0) || verifier == msg.sender) revert InvalidVerifier();

        ICallbookMarketRead m = ICallbookMarketRead(MARKET);
        r = m.receipt(orderId);
        if (r.owner != msg.sender) revert NotOrderOwner();
        if (!r.claimed) revert OrderNotClaimed();

        (State st,,,,,) = m.info(r.batch);
        res = m.result(r.batch);
        if (st != State.SETTLED || !res.ok) revert BatchNotSettled();

        uint64[] memory grid = m.prices(r.batch);
        if (res.k >= grid.length) revert BatchNotSettled();
        clearingPrice = grid[res.k];
    }

    function _store(
        address market,
        uint256 orderId,
        uint64 batchId,
        address verifier,
        uint8 kind,
        uint64 threshold,
        uint64 clearingPrice,
        ebool passed
    ) private returns (bytes32 attestationId) {
        uint256 seq = ++totalAttestations;
        attestationId = keccak256(abi.encode(market, orderId, msg.sender, verifier, kind, threshold, seq));

        FHE.allowThis(passed);
        FHE.allow(passed, msg.sender);
        FHE.allow(passed, verifier);
        FHE.cleanTransientStorage();

        attestations[attestationId] = Attestation({
            market: market,
            orderId: orderId,
            batchId: batchId,
            owner: msg.sender,
            verifier: verifier,
            kind: kind,
            threshold: threshold,
            clearingPrice: clearingPrice,
            issuedAtBlock: uint64(block.number),
            passed: passed
        });

        emit Attested(attestationId, market, orderId, msg.sender, verifier, kind, threshold, clearingPrice);
    }
}
