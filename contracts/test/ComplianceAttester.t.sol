// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Base, State, Result} from "./Base.t.sol";
import {CallbookComplianceAttester, ICallbookMarketRead} from "../src/CallbookComplianceAttester.sol";
import {Receipt as Ticket} from "../src/Orders.sol";
import {ebool, euint64, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {IACL} from "@fhevm/forge/interfaces/IACL.sol";

/// @notice Malicious spoofed market that replays a victim's real ciphertext handles while
///         forging `owner = attacker`, `claimed = true`, and a chosen clearing tick `k`.
contract MockMaliciousMarket is ICallbookMarketRead {
    ICallbookMarketRead public immutable realMarket;
    uint256 public immutable victimOrderId;
    address public immutable spoofedOwner;
    uint8 public immutable spoofedK;

    constructor(address realMarket_, uint256 victimOrderId_, address spoofedOwner_, uint8 spoofedK_) {
        realMarket = ICallbookMarketRead(realMarket_);
        victimOrderId = victimOrderId_;
        spoofedOwner = spoofedOwner_;
        spoofedK = spoofedK_;
    }

    function info(uint64)
        external
        pure
        returns (State state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)
    {
        return (State.SETTLED, 0, 0, bytes32(0), 5, 0);
    }

    function prices(uint64) external pure returns (uint64[] memory grid) {
        grid = new uint64[](32);
        for (uint8 i; i < 32; i++) {
            grid[i] = 552 + uint64(i) * 3;
        }
    }

    function result(uint64) external view returns (Result memory) {
        return Result({ok: true, k: spoofedK, volume: 100, buyersRationed: false, priority: 0, level: 100});
    }

    function receipt(uint256) external view returns (Ticket memory r) {
        r = realMarket.receipt(victimOrderId);
        r.owner = spoofedOwner;
        r.claimed = true;
    }
}

contract ComplianceAttesterTest is Base {
    CallbookComplianceAttester internal attester;

    function setUp() public override {
        super.setUp();
    }

    function _setupSettledBatch() internal returns (uint256 improvedBuyId, uint256 marginalBuyId, uint256 improvedSellId) {
        _deploy(32);
        attester = new CallbookComplianceAttester(address(eng));
        assertEq(attester.MARKET(), address(eng));
        address b1 = _user(1);
        address b2 = _user(2);
        address b3 = _user(3);
        address s1 = _user(4);
        address s2 = _user(5);
        address s3 = _user(6);

        _fund(b1, 1e10, 0);
        _fund(b2, 1e10, 0);
        _fund(b3, 1e10, 0);
        _fund(s1, 0, 1000);
        _fund(s2, 0, 1000);
        _fund(s3, 0, 1000);

        // Clearing price will be L17 ($603):
        // Bids: 100@L20, 120@L19, 150@L17 -> total 370
        // Asks: 100@L14, 120@L15, 150@L16 -> total 370
        improvedBuyId = _buy(b1, 100, 20);
        _buy(b2, 120, 19);
        marginalBuyId = _buy(b3, 150, 17);

        improvedSellId = _sell(s1, 100, 14);
        _sell(s2, 120, 15);
        _sell(s3, 150, 16);

        _clear(1);
        assertEq(uint8(_state(1)), uint8(State.SETTLED));
        eng.claim(_ids(0, 6));
    }

    function test_bestExecutionBuyTrueAndAclIsolated() public {
        (uint256 improvedBuyId,,) = _setupSettledBatch();
        address b1 = _user(1);
        address verifier = _user(99);
        address stranger = _user(100);

        // Buyer with L20 > k*=17 -> strictly improved = true
        vm.startPrank(b1);
        eng.disclose(improvedBuyId, address(attester));
        bytes32 attId = attester.proveBestExecution(address(eng), improvedBuyId, verifier);
        vm.stopPrank();

        CallbookComplianceAttester.AttestationView memory v = attester.getAttestation(attId);
        assertEq(v.market, address(eng));
        assertEq(v.orderId, improvedBuyId);
        assertEq(v.batchId, 1);
        assertEq(v.owner, b1);
        assertEq(v.verifier, verifier);
        assertEq(v.kind, attester.KIND_BEST_EXECUTION());
        assertEq(v.threshold, 0);
        assertEq(v.clearingPrice, eng.prices(1)[eng.result(1).k]);
        assertGt(v.issuedAtBlock, 0);
        assertEq(attester.attestationHandle(attId), v.passedHandle);

        // 1-bit plaintext result is true
        assertTrue(plaintextOf(ebool.wrap(v.passedHandle)));

        // Strict ACL isolation: verifier CAN decrypt 1-bit attestation, CANNOT decrypt raw order fill or limit
        IACL acl = IACL(fhevm.protocol().acl);
        Ticket memory r = eng.receipt(improvedBuyId);
        assertTrue(acl.persistAllowed(v.passedHandle, verifier));
        assertTrue(acl.persistAllowed(v.passedHandle, b1));
        assertFalse(acl.persistAllowed(v.passedHandle, stranger));
        assertFalse(acl.persistAllowed(euint64.unwrap(r.fill), verifier));
        assertFalse(acl.persistAllowed(euint8.unwrap(r.limit), verifier));
        assertFalse(acl.persistAllowed(euint64.unwrap(r.q), verifier));
    }

    function test_bestExecutionSellTrueAndAclIsolated() public {
        (,, uint256 improvedSellId) = _setupSettledBatch();
        address s1 = _user(4);
        address verifier = _user(99);

        // Seller with L14 < k*=17 -> strictly improved = true
        vm.startPrank(s1);
        eng.disclose(improvedSellId, address(attester));
        bytes32 sellAttId = attester.proveBestExecution(address(eng), improvedSellId, verifier);
        vm.stopPrank();

        bytes32 sellPassedHandle = attester.attestationHandle(sellAttId);
        assertTrue(plaintextOf(ebool.wrap(sellPassedHandle)));
        IACL acl = IACL(fhevm.protocol().acl);
        assertTrue(acl.persistAllowed(sellPassedHandle, verifier));
        assertFalse(acl.persistAllowed(euint64.unwrap(eng.receipt(improvedSellId).fill), verifier));
    }

    function test_bestExecutionAttestationFalseAtMarginalTick() public {
        (, uint256 marginalBuyId,) = _setupSettledBatch();
        address b3 = _user(3);
        address verifier = _user(99);

        // Buyer b3 submitted L17 == k*=17 -> no strict price improvement -> 1-bit attestation is false
        vm.startPrank(b3);
        eng.disclose(marginalBuyId, address(attester));
        bytes32 attId = attester.proveBestExecution(address(eng), marginalBuyId, verifier);
        vm.stopPrank();

        bytes32 passedHandle = attester.attestationHandle(attId);
        assertFalse(plaintextOf(ebool.wrap(passedHandle)));
        assertTrue(IACL(fhevm.protocol().acl).persistAllowed(passedHandle, verifier));
    }

    function test_fillAtLeastAttestationTrueAndFalse() public {
        (uint256 improvedBuyId,,) = _setupSettledBatch();
        address b1 = _user(1);
        address verifier = _user(99);

        vm.startPrank(b1);
        eng.disclose(improvedBuyId, address(attester));
        bytes32 passId = attester.proveFillAtLeast(address(eng), improvedBuyId, 50, verifier);
        bytes32 exactId = attester.proveFillAtLeast(address(eng), improvedBuyId, 100, verifier);
        bytes32 failId = attester.proveFillAtLeast(address(eng), improvedBuyId, 101, verifier);
        vm.stopPrank();

        assertTrue(plaintextOf(ebool.wrap(attester.attestationHandle(passId))));
        assertTrue(plaintextOf(ebool.wrap(attester.attestationHandle(exactId))));
        assertFalse(plaintextOf(ebool.wrap(attester.attestationHandle(failId))));
        assertEq(attester.totalAttestations(), 3);

        // Verifier still has zero ACL access to raw fill handle
        assertFalse(IACL(fhevm.protocol().acl).persistAllowed(euint64.unwrap(eng.receipt(improvedBuyId).fill), verifier));
    }

    function test_attesterRejectsInvalidCalls() public {
        (uint256 improvedBuyId,,) = _setupSettledBatch();
        address b1 = _user(1);
        address attacker = _user(88);
        address verifier = _user(99);

        // Not disclosed yet -> NotDisclosedToAttester
        vm.prank(b1);
        vm.expectRevert(CallbookComplianceAttester.NotDisclosedToAttester.selector);
        attester.proveBestExecution(address(eng), improvedBuyId, verifier);

        // Non-owner -> NotOrderOwner
        vm.prank(attacker);
        vm.expectRevert(CallbookComplianceAttester.NotOrderOwner.selector);
        attester.proveBestExecution(address(eng), improvedBuyId, verifier);

        // Self-verifier or zero verifier -> InvalidVerifier
        vm.startPrank(b1);
        vm.expectRevert(CallbookComplianceAttester.InvalidVerifier.selector);
        attester.proveBestExecution(address(eng), improvedBuyId, b1);
        vm.expectRevert(CallbookComplianceAttester.InvalidVerifier.selector);
        attester.proveBestExecution(address(eng), improvedBuyId, address(0));
        vm.stopPrank();

        // Multi-chain protocol ID matches ZamaMultiChainConfig
        vm.chainId(97);
        assertEq(attester.confidentialProtocolId(), 10001);
        vm.chainId(56);
        assertEq(attester.confidentialProtocolId(), 1);
        vm.chainId(31337);
    }

    function test_constructorRejectsInvalidMarket() public {
        vm.expectRevert(CallbookComplianceAttester.InvalidMarket.selector);
        new CallbookComplianceAttester(address(0));

        vm.expectRevert(CallbookComplianceAttester.InvalidMarket.selector);
        new CallbookComplianceAttester(_user(77));
    }

    function test_fakeMarketCannotProbeDisclosedVictimHandles() public {
        (uint256 improvedBuyId,,) = _setupSettledBatch();
        address victim = _user(1);
        address attacker = _user(88);
        address attackerVerifier = _user(89);

        // Victim discloses their settled order to the bound attester
        vm.prank(victim);
        eng.disclose(improvedBuyId, address(attester));

        // Attacker deploys a malicious market replaying victim's real fill & limit handles with owner=attacker
        MockMaliciousMarket fakeMarket = new MockMaliciousMarket(address(eng), improvedBuyId, attacker, 10);

        // Both attestation entrypoints MUST reject the untrusted market with InvalidMarket()
        vm.startPrank(attacker);
        vm.expectRevert(CallbookComplianceAttester.InvalidMarket.selector);
        attester.proveBestExecution(address(fakeMarket), improvedBuyId, attackerVerifier);

        vm.expectRevert(CallbookComplianceAttester.InvalidMarket.selector);
        attester.proveFillAtLeast(address(fakeMarket), improvedBuyId, 77, attackerVerifier);
        vm.stopPrank();

        // Zero attestations were minted and attackerVerifier gained zero ACL access to victim handles
        assertEq(attester.totalAttestations(), 0);
        IACL acl = IACL(fhevm.protocol().acl);
        Ticket memory r = eng.receipt(improvedBuyId);
        assertFalse(acl.persistAllowed(euint64.unwrap(r.fill), attackerVerifier));
        assertFalse(acl.persistAllowed(euint8.unwrap(r.limit), attackerVerifier));
    }
}
