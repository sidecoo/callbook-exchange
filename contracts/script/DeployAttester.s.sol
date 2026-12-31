// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {CallbookComplianceAttester} from "../src/CallbookComplianceAttester.sol";

/// @title DeployAttester
/// @notice Deploys the standalone, zero-redeploy CallbookComplianceAttester plugin contract.
contract DeployAttester is Script {
    address internal constant DEFAULT_CHAIN_97_MARKET = 0xD0D4DEa970Ff4a908A964d094aCf84D79840301E;

    function run() external returns (CallbookComplianceAttester attester) {
        address market = vm.envOr("MARKET_ADDRESS", DEFAULT_CHAIN_97_MARKET);

        vm.startBroadcast();
        attester = new CallbookComplianceAttester(market);
        vm.stopBroadcast();

        console2.log("Chain ID:", block.chainid);
        console2.log("Protocol ID:", attester.confidentialProtocolId());
        console2.log("Bound MARKET:", attester.MARKET());
        console2.log("CallbookComplianceAttester:", address(attester));
    }
}
