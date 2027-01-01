// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/interfaces/IERC20Metadata.sol";
import {euint64} from "encrypted-types/EncryptedTypes.sol";
import {ConfidentialWBNB} from "../src/ConfidentialWBNB.sol";
import {MarketFactory} from "../src/MarketFactory.sol";
import {TwoSidedMarket} from "../src/TwoSidedMarket.sol";
import {CallbookComplianceAttester} from "../src/CallbookComplianceAttester.sol";

interface IZamaVersioned {
    function getVersion() external view returns (string memory);
}

interface IZamaACL {
    function paused() external view returns (bool);
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
}

interface IZamaExecutor {
    function getHCULimitAddress() external view returns (address);
    function getInputVerifierAddress() external view returns (address);
}

interface IZamaKMSVerifier {
    function getThreshold() external view returns (uint256);
    function getKmsSigners() external view returns (address[] memory);
    function getCurrentKmsContextId() external view returns (uint256);
}

interface IZamaHCULimit {
    function getMaxHCUPerTx() external view returns (uint48);
    function getMaxHCUDepthPerTx() external view returns (uint48);
    function getGlobalHCUCapPerBlock() external view returns (uint48);
}

interface IERC7984Quote {
    function confidentialProtocolId() external view returns (uint256);
    function maxTotalSupply() external view returns (uint64);
    function decimals() external view returns (uint8);
}

/// @title DeployBscMainnet
/// @notice Fail-closed, gas-bounded BSC Mainnet (Chain 56) deployment and verification script
///         for Callbook Exchange against live Zama Protocol Chain-56 host contracts:
///           - ACL           : 0xf54F39596A0CADd7b6f3611053e710CC334f5bc9 (ACL v0.5.0)
///           - FHEVMExecutor : 0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25 (FHEVMExecutor v0.6.0)
///           - KMSVerifier   : 0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F (KMSVerifier v0.4.0)
///           - Official WBNB : 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c
///
///         Modes:
///           1. Base readiness deploy (QUOTE_TOKEN unset): deploys ConfidentialWBNB + Clearing +
///              Orders + standalone TwoSidedMarket implementation, and runs a tiny 0.0001 BNB
///              depositAndWrap verification (fail-closed: refuses to lock MarketFactory.quote to
///              a dummy address before official Zama cUSDT/cUSDC is supplied).
///           2. Full exchange deploy (QUOTE_TOKEN=<official ERC-7984 cUSDT/cUSDC>): validates
///              QUOTE_TOKEN.confidentialProtocolId() == 1 and maxTotalSupply() > 0, deploys
///              ConfidentialWBNB + Clearing + Orders + MarketFactory (including TwoSidedMarket impl),
///              optionally creates the cWBNB/quote market + CallbookComplianceAttester (CREATE_MARKET=true),
///              and verifies depositAndWrap(0.0001 BNB).
///
///         Dry-run fork verification (zero spend):
///           forge script script/DeployBscMainnet.s.sol --fork-url https://bsc-rpc.publicnode.com -vv
contract DeployBscMainnet is Script {
    uint256 public constant BSC_MAINNET_CHAIN_ID = 56;
    uint256 public constant ZAMA_MAINNET_PROTOCOL_ID = 1;

    // Official BSC Mainnet (Chain 56) WBNB & live Zama Protocol host contracts (from ZamaConfig.sol)
    address public constant BSC_MAINNET_WBNB = 0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c;
    address public constant ZAMA_MAINNET_ACL = 0xf54F39596A0CADd7b6f3611053e710CC334f5bc9;
    address public constant ZAMA_MAINNET_EXECUTOR = 0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25;
    address public constant ZAMA_MAINNET_KMS = 0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F;

    uint8 public constant DEFAULT_LEVELS = 32;
    uint64 public constant DEFAULT_DEADLINE = 3600;
    uint64 public constant DEFAULT_MIN_ANCHOR_VOLUME = 10_000; // 0.01 BNB
    uint64 public constant DEFAULT_CENTER = 600;
    uint256 public constant DEFAULT_VERIFY_WRAP_WEI = 1e14; // 0.0001 BNB = 100 lots
    uint256 public constant MAX_VERIFY_WRAP_WEI = 1e16; // 0.01 BNB safety cap

    struct DeployReport {
        address cWbnb;
        address marketImpl;
        address factory;
        address market;
        address attester;
        uint256 gasCWbnb;
        uint256 gasWrapVerify;
        uint256 gasCoreOrFactory;
        uint256 gasCreateMarket;
        uint256 gasAttester;
        uint256 totalGas;
    }

    function _preflightZamaChain56() internal view {
        require(block.chainid == BSC_MAINNET_CHAIN_ID, "DeployBscMainnet: must run on BSC Mainnet (chain 56)");
        require(BSC_MAINNET_WBNB.code.length > 0, "WBNB missing bytecode");
        require(IERC20Metadata(BSC_MAINNET_WBNB).decimals() == 18, "WBNB decimals != 18");
        require(ZAMA_MAINNET_ACL.code.length > 0, "Zama Chain-56 ACL missing");
        require(ZAMA_MAINNET_EXECUTOR.code.length > 0, "Zama Chain-56 FHEVMExecutor missing");
        require(ZAMA_MAINNET_KMS.code.length > 0, "Zama Chain-56 KMSVerifier missing");
        require(!IZamaACL(ZAMA_MAINNET_ACL).paused(), "Zama Chain-56 ACL is paused");

        address hcuLimit = IZamaExecutor(ZAMA_MAINNET_EXECUTOR).getHCULimitAddress();
        address inputVerifier = IZamaExecutor(ZAMA_MAINNET_EXECUTOR).getInputVerifierAddress();
        require(hcuLimit.code.length > 0 && inputVerifier.code.length > 0, "Zama auxiliary contracts missing");

        uint48 maxTxHcu = IZamaHCULimit(hcuLimit).getMaxHCUPerTx();
        uint48 maxDepthHcu = IZamaHCULimit(hcuLimit).getMaxHCUDepthPerTx();
        uint48 blockCap = IZamaHCULimit(hcuLimit).getGlobalHCUCapPerBlock();
        require(maxTxHcu >= 20_000_000, "Chain-56 maxHCUPerTx below 20M safety floor");
        require(maxDepthHcu >= 5_000_000, "Chain-56 maxHCUDepthPerTx below 5M safety floor");

        uint256 kmsThreshold = IZamaKMSVerifier(ZAMA_MAINNET_KMS).getThreshold();
        uint256 kmsSigners = IZamaKMSVerifier(ZAMA_MAINNET_KMS).getKmsSigners().length;
        require(kmsThreshold > 0 && kmsSigners >= kmsThreshold, "Invalid Chain-56 KMS quorum");

        console2.log("=== Zama Chain-56 Pre-Flight Verified ===");
        console2.log("Block number       :", block.number);
        console2.log("ACL version        :", IZamaVersioned(ZAMA_MAINNET_ACL).getVersion());
        console2.log("Executor version   :", IZamaVersioned(ZAMA_MAINNET_EXECUTOR).getVersion());
        console2.log("KMSVerifier version:", IZamaVersioned(ZAMA_MAINNET_KMS).getVersion());
        console2.log("HCULimit address   :", hcuLimit);
        console2.log("HCULimit version   :", IZamaVersioned(hcuLimit).getVersion());
        console2.log("InputVerifier addr :", inputVerifier);
        console2.log("maxHCUPerTx        :", uint256(maxTxHcu));
        console2.log("maxHCUDepthPerTx   :", uint256(maxDepthHcu));
        console2.log("globalHCUCapPerBlk :", uint256(blockCap));
        console2.log("KMS quorum         :", kmsThreshold, "/", kmsSigners);
    }

    function run() external returns (DeployReport memory rep) {
        _preflightZamaChain56();

        address quoteToken = vm.envOr("QUOTE_TOKEN", address(0));
        bool createMarket = vm.envOr("CREATE_MARKET", false);
        bool skipWrapVerify = vm.envOr("SKIP_DEPOSIT_VERIFY", false);
        uint256 verifyWrapWei = vm.envOr("VERIFY_DEPOSIT_WEI", DEFAULT_VERIFY_WRAP_WEI);
        uint64 initialCenter = uint64(vm.envOr("INITIAL_CENTER", uint256(DEFAULT_CENTER)));
        uint64 minAnchor = uint64(vm.envOr("MIN_ANCHOR_VOLUME", uint256(DEFAULT_MIN_ANCHOR_VOLUME)));

        require(verifyWrapWei <= MAX_VERIFY_WRAP_WEI, "VERIFY_DEPOSIT_WEI exceeds 0.01 BNB cap");
        if (!skipWrapVerify) {
            require(verifyWrapWei > 0 && verifyWrapWei % 1e12 == 0, "VERIFY_DEPOSIT_WEI must be positive multiple of 1e12");
        }
        if (createMarket) {
            require(quoteToken != address(0), "CREATE_MARKET=true requires QUOTE_TOKEN");
        }
        if (quoteToken != address(0)) {
            require(quoteToken.code.length > 0, "QUOTE_TOKEN has no bytecode");
            require(
                IERC7984Quote(quoteToken).confidentialProtocolId() == ZAMA_MAINNET_PROTOCOL_ID,
                "QUOTE_TOKEN protocolId != 1"
            );
            require(IERC7984Quote(quoteToken).maxTotalSupply() > 0, "QUOTE_TOKEN maxTotalSupply == 0");
        }

        vm.startBroadcast();

        // 1. Deploy ConfidentialWBNB over official BSC Mainnet WBNB
        uint256 g0 = gasleft();
        ConfidentialWBNB cWbnb = new ConfidentialWBNB(IERC20(BSC_MAINNET_WBNB));
        rep.gasCWbnb = g0 - gasleft();
        rep.cWbnb = address(cWbnb);

        // 2. Verify live Chain-56 depositAndWrap(0.0001 BNB) + Zama ACL grant
        if (!skipWrapVerify) {
            address recipient = tx.origin;
            uint256 gWrap = gasleft();
            euint64 minted = cWbnb.depositAndWrap{value: verifyWrapWei}(recipient);
            rep.gasWrapVerify = gWrap - gasleft();
            require(euint64.unwrap(minted) != bytes32(0), "depositAndWrap returned zero handle");
            bytes32 balHandle = euint64.unwrap(cWbnb.confidentialBalanceOf(recipient));
            require(balHandle != bytes32(0), "confidentialBalanceOf zero");
            require(IZamaACL(ZAMA_MAINNET_ACL).persistAllowed(balHandle, recipient), "recipient ACL missing");
            require(IZamaACL(ZAMA_MAINNET_ACL).persistAllowed(balHandle, address(cWbnb)), "cWBNB ACL missing");
        }

        // 3. Deploy Core Exchange (MarketFactory + TwoSidedMarket impl + Clearing/Orders libraries)
        //    Fail-closed: only deploy MarketFactory when a verified ERC-7984 QUOTE_TOKEN is supplied;
        //    otherwise deploy standalone TwoSidedMarket implementation (which links Clearing & Orders).
        if (quoteToken != address(0)) {
            uint256 gFac = gasleft();
            MarketFactory factory = new MarketFactory(quoteToken, DEFAULT_LEVELS, DEFAULT_DEADLINE, minAnchor);
            rep.gasCoreOrFactory = gFac - gasleft();
            rep.factory = address(factory);
            rep.marketImpl = factory.implementation();

            if (createMarket) {
                uint256 gMkt = gasleft();
                TwoSidedMarket market = factory.create(address(cWbnb), initialCenter);
                rep.gasCreateMarket = gMkt - gasleft();
                rep.market = address(market);

                uint256 gAtt = gasleft();
                CallbookComplianceAttester attester = new CallbookComplianceAttester(address(market));
                rep.gasAttester = gAtt - gasleft();
                rep.attester = address(attester);
            }
        } else {
            uint256 gImpl = gasleft();
            TwoSidedMarket impl = new TwoSidedMarket();
            rep.gasCoreOrFactory = gImpl - gasleft();
            rep.marketImpl = address(impl);
        }

        vm.stopBroadcast();

        // Post-deployment invariants
        require(cWbnb.underlying() == BSC_MAINNET_WBNB, "cWBNB underlying mismatch");
        require(cWbnb.decimals() == 6, "cWBNB decimals mismatch");
        require(cWbnb.rate() == 1e12, "cWBNB rate mismatch");
        require(cWbnb.confidentialProtocolId() == ZAMA_MAINNET_PROTOCOL_ID, "cWBNB protocolId != 1");
        require(
            TwoSidedMarket(rep.marketImpl).confidentialProtocolId() == ZAMA_MAINNET_PROTOCOL_ID,
            "TwoSidedMarket impl protocolId != 1"
        );
        if (rep.market != address(0)) {
            TwoSidedMarket m = TwoSidedMarket(rep.market);
            require(m.K() == DEFAULT_LEVELS, "market K != 32");
            require(m.deadline() == DEFAULT_DEADLINE, "market deadline != 3600");
            require(m.minAnchorVolume() == minAnchor, "market minAnchor mismatch");
            require(m.confidentialProtocolId() == ZAMA_MAINNET_PROTOCOL_ID, "market protocolId != 1");
            require(CallbookComplianceAttester(rep.attester).MARKET() == rep.market, "attester MARKET mismatch");
        }

        rep.totalGas =
            rep.gasCWbnb + rep.gasWrapVerify + rep.gasCoreOrFactory + rep.gasCreateMarket + rep.gasAttester;

        console2.log("=== BSC Mainnet (Chain 56) Deployment Summary ===");
        console2.log("ConfidentialWBNB       :", rep.cWbnb, "| gas:", rep.gasCWbnb);
        if (!skipWrapVerify) {
            console2.log("depositAndWrap(wei)    :", verifyWrapWei, "| gas:", rep.gasWrapVerify);
        }
        console2.log("TwoSidedMarket Impl    :", rep.marketImpl);
        if (rep.factory != address(0)) {
            console2.log("MarketFactory          :", rep.factory, "| gas:", rep.gasCoreOrFactory);
            if (rep.market != address(0)) {
                console2.log("TwoSidedMarket Clone   :", rep.market, "| gas:", rep.gasCreateMarket);
                console2.log("ComplianceAttester v2  :", rep.attester, "| gas:", rep.gasAttester);
            }
        } else {
            console2.log("TwoSidedMarket Impl gas:", rep.gasCoreOrFactory);
            console2.log("MarketFactory          : SKIPPED (fail-closed: set QUOTE_TOKEN=<official ERC-7984 cUSDT/cUSDC>)");
        }
        console2.log("Sum measured inner gas :", rep.totalGas);
        console2.log("Est BNB @ 0.1 gwei (wei):", rep.totalGas * 1e8);
        console2.log("Est BNB @ 1.0 gwei (wei):", rep.totalGas * 1e9);
    }
}
