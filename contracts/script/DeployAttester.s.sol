// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {CallbookComplianceAttester} from "../src/CallbookComplianceAttester.sol";

/// @title DeployAttester
/// @notice Deploys the standalone, zero-redeploy CallbookComplianceAttester plugin contract.
contract DeployAttester is Script {
    function run() external returns (CallbookComplianceAttester attester) {
        vm.startBroadcast();
        attester = new CallbookComplianceAttester();
        vm.stopBroadcast();

        console2.log("Chain ID:", block.chainid);
        console2.log("Protocol ID:", attester.confidentialProtocolId());
        console2.log("CallbookComplianceAttester:", address(attester));
    }
}
