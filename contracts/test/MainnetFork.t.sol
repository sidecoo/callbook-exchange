// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/interfaces/IERC20Metadata.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ERC20Wrapper
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {euint64} from "encrypted-types/EncryptedTypes.sol";
import {ConfidentialWBNB} from "../src/ConfidentialWBNB.sol";
import {MarketFactory} from "../src/MarketFactory.sol";
import {TwoSidedMarket} from "../src/TwoSidedMarket.sol";
import {CallbookComplianceAttester} from "../src/CallbookComplianceAttester.sol";

interface IMainnetZamaVersioned {
    function getVersion() external view returns (string memory);
}

interface IMainnetACL {
    function paused() external view returns (bool);
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
}

interface IMainnetExecutor {
    function getHCULimitAddress() external view returns (address);
    function getInputVerifierAddress() external view returns (address);
}

interface IMainnetKMS {
    function getThreshold() external view returns (uint256);
    function getKmsSigners() external view returns (address[] memory);
    function getCurrentKmsContextId() external view returns (uint256);
}

interface IMainnetHCULimit {
    function getMaxHCUPerTx() external view returns (uint48);
    function getMaxHCUDepthPerTx() external view returns (uint48);
    function getGlobalHCUCapPerBlock() external view returns (uint48);
}

/// @dev Fork-test-only unmodified OZ ERC7984ERC20Wrapper over official BSC Mainnet USDT (zero edits to src/).
contract ForkConfidentialUSDT is ZamaMultiChainConfig, ERC7984ERC20Wrapper {
    constructor(IERC20 usdt) ERC7984("Confidential Tether USD", "cUSDT", "") ERC7984ERC20Wrapper(usdt) {}
}

/// @notice Live BSC Mainnet (Chain 56) fork verification against Zama Protocol Chain-56 host contracts:
///         ACL v0.5.0, FHEVMExecutor v0.6.0, KMSVerifier v0.4.0 (7/13 signers), HCULimit v0.5.0 (20M/5M),
///         and InputVerifier v0.2.0. Automatically excluded from offline CI (`--no-match-contract ForkTest`).
contract MainnetForkTest is Test {
    address constant WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address constant ZAMA_ACL = 0xf54F39596A0CADd7b6f3611053e710CC334f5bc9;
    address constant ZAMA_EXECUTOR = 0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25;
    address constant ZAMA_KMS = 0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F;

    bool internal forked;

    function setUp() public {
        if (block.chainid == 56) {
            forked = true;
            return;
        }
        string memory rpc = vm.envOr("BNB_SMART_CHAIN_MAINNET_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
    }

    function _assertLiveZamaChain56() internal view {
        assertEq(block.chainid, 56, "must be BSC Mainnet chain 56");
        assertGt(ZAMA_ACL.code.length, 0, "ACL code");
        assertGt(ZAMA_EXECUTOR.code.length, 0, "Executor code");
        assertGt(ZAMA_KMS.code.length, 0, "KMS code");
        assertFalse(IMainnetACL(ZAMA_ACL).paused(), "ACL must not be paused");
        assertEq(IMainnetZamaVersioned(ZAMA_ACL).getVersion(), "ACL v0.5.0");
        assertEq(IMainnetZamaVersioned(ZAMA_EXECUTOR).getVersion(), "FHEVMExecutor v0.6.0");
        assertEq(IMainnetZamaVersioned(ZAMA_KMS).getVersion(), "KMSVerifier v0.4.0");

        address hcuLimit = IMainnetExecutor(ZAMA_EXECUTOR).getHCULimitAddress();
        address inputVerifier = IMainnetExecutor(ZAMA_EXECUTOR).getInputVerifierAddress();
        assertEq(IMainnetZamaVersioned(hcuLimit).getVersion(), "HCULimit v0.5.0");
        assertEq(IMainnetZamaVersioned(inputVerifier).getVersion(), "InputVerifier v0.2.0");
        assertEq(IMainnetHCULimit(hcuLimit).getMaxHCUPerTx(), 20_000_000, "Chain 56 HCU tx cap");
        assertEq(IMainnetHCULimit(hcuLimit).getMaxHCUDepthPerTx(), 5_000_000, "Chain 56 HCU depth cap");

        assertEq(IMainnetKMS(ZAMA_KMS).getThreshold(), 7, "Chain 56 KMS threshold");
        assertEq(IMainnetKMS(ZAMA_KMS).getKmsSigners().length, 13, "Chain 56 KMS signers");
        assertGt(IMainnetKMS(ZAMA_KMS).getCurrentKmsContextId(), 0, "Chain 56 KMS context");
        assertEq(IERC20Metadata(WBNB).decimals(), 18, "WBNB decimals");
        assertEq(IERC20Metadata(USDT).decimals(), 18, "USDT decimals");
    }

    function _verifyDepositAndWrap(ConfidentialWBNB cWbnb) internal returns (uint256 gasWrap) {
        address trader = address(0xC0FFEE56);
        vm.deal(trader, 1 ether);
        uint256 wbnbBefore = IERC20(WBNB).balanceOf(address(cWbnb));
        uint256 gWrap = gasleft();
        vm.prank(trader);
        euint64 minted = cWbnb.depositAndWrap{value: 1e14}(trader);
        gasWrap = gWrap - gasleft();

        assertEq(IERC20(WBNB).balanceOf(address(cWbnb)) - wbnbBefore, 1e14, "WBNB backing increased by 0.0001 BNB");
        bytes32 balHandle = euint64.unwrap(cWbnb.confidentialBalanceOf(trader));
        assertTrue(euint64.unwrap(minted) != bytes32(0), "minted handle non-zero");
        assertTrue(balHandle != bytes32(0), "balance handle non-zero");
        assertTrue(IMainnetACL(ZAMA_ACL).persistAllowed(balHandle, trader), "trader ACL granted on Chain 56");
        assertTrue(IMainnetACL(ZAMA_ACL).persistAllowed(balHandle, address(cWbnb)), "cWBNB ACL granted on Chain 56");
        assertFalse(IMainnetACL(ZAMA_ACL).persistAllowed(balHandle, address(0xDEAD)), "stranger ACL denied on Chain 56");
    }

    function test_fork_chain56_zamaLiveHostAndFullDeployWithDepositAndWrap() public {
        vm.skip(!forked);
        _assertLiveZamaChain56();

        uint256 g = gasleft();
        ConfidentialWBNB cWbnb = new ConfidentialWBNB(IERC20(WBNB));
        console2.log("CHAIN56_FORK_BLOCK:", block.number);
        console2.log("GAS_CWBNB:", g - gasleft());

        assertEq(cWbnb.underlying(), WBNB);
        assertEq(cWbnb.decimals(), 6);
        assertEq(cWbnb.rate(), 1e12);
        assertEq(cWbnb.confidentialProtocolId(), 1, "Chain 56 protocolId must be 1");
        console2.log("GAS_DEPOSIT_AND_WRAP_0001BNB:", _verifyDepositAndWrap(cWbnb));

        g = gasleft();
        ForkConfidentialUSDT cUsdt = new ForkConfidentialUSDT(IERC20(USDT));
        console2.log("GAS_FORK_CUSDT_WRAPPER:", g - gasleft());
        assertEq(cUsdt.confidentialProtocolId(), 1);
        assertEq(cUsdt.decimals(), 6);
        assertEq(cUsdt.rate(), 1e12);

        g = gasleft();
        MarketFactory factory = new MarketFactory(address(cUsdt), 32, 3600, 10_000);
        console2.log("GAS_MARKET_FACTORY_AND_IMPL:", g - gasleft());
        assertEq(TwoSidedMarket(factory.implementation()).confidentialProtocolId(), 1);

        g = gasleft();
        TwoSidedMarket market = factory.create(address(cWbnb), 600);
        console2.log("GAS_CREATE_MARKET_CLONE:", g - gasleft());

        g = gasleft();
        CallbookComplianceAttester attester = new CallbookComplianceAttester(address(market));
        console2.log("GAS_COMPLIANCE_ATTESTER:", g - gasleft());

        assertEq(market.K(), 32);
        assertEq(market.deadline(), 3600);
        assertEq(market.minAnchorVolume(), 10_000);
        assertEq(market.confidentialProtocolId(), 1);
        assertEq(attester.MARKET(), address(market));
        assertEq(attester.confidentialProtocolId(), 1);
    }
}
