// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "../contracts/DAOBase.sol";

// Открывает внутренние методы DAOBase для локальных тестов.
contract DAOBaseHarness is DAOBase {
    constructor(address[] memory initialFounders, uint256[] memory initialWeights)
        DAOBase(initialFounders, initialWeights)
    {}

    event SnapshotCreated(uint256 indexed snapshotId);

    function createSnapshot() external {
        emit SnapshotCreated(_createSnapshot());
    }

    function snapshotWeight(uint256 snapshotId, address account) external view returns (uint256) {
        return _snapshotWeight(snapshotId, account);
    }

    function snapshotFounderCount(uint256 snapshotId) external view returns (uint256) {
        return _snapshotFounderCount(snapshotId);
    }

    function transferVotes(address from, address to, uint256 amount) external {
        _transferVotes(from, to, amount);
    }
}
