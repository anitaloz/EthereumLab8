// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

abstract contract DAOBase {
    error InvalidInitialDistribution();
    error InvalidFounderAddress();
    error InvalidVotingWeight();
    error FounderAlreadyExists(address account);
    error NotFounder(address account);
    error InsufficientVotingWeight(address account, uint256 requested);

    struct Snapshot {
        uint256 founderCount;
        mapping(address => uint256) weights;
    }

    uint256 public immutable totalVotes;
    mapping(address => uint256) public votingWeight;
    address[] private founders;
    // Индекс плюс один позволяет отличить первый элемент от отсутствующего адреса.
    mapping(address => uint256) private founderPosition;
    Snapshot[] private snapshots;

    constructor(address[] memory initialFounders, uint256[] memory initialWeights) {
        if (initialFounders.length == 0 || initialFounders.length != initialWeights.length) {
            revert InvalidInitialDistribution();
        }

        uint256 total;
        for (uint256 i = 0; i < initialFounders.length; i++) {
            _addFounder(initialFounders[i], initialWeights[i]);
            total += initialWeights[i];
        }
        totalVotes = total;
    }

    function isFounder(address account) public view returns (bool) {
        return votingWeight[account] != 0;
    }

    function founderCount() public view returns (uint256) {
        return founders.length;
    }

    // Порядок адресов может измениться после выбытия учредителя.
    function founderAt(uint256 index) public view returns (address) {
        return founders[index];
    }

    function _requireFounder(address account) internal view {
        if (!isFounder(account)) revert NotFounder(account);
    }

    // Ненулевой вес в снимке определяет право голоса в конкретном голосовании.
    function _createSnapshot() internal returns (uint256 snapshotId) {
        snapshotId = snapshots.length;
        Snapshot storage snapshot = snapshots.push();
        snapshot.founderCount = founders.length;
        for (uint256 i = 0; i < snapshot.founderCount; i++) {
            address founder = founders[i];
            snapshot.weights[founder] = votingWeight[founder];
        }
    }

    function _snapshotWeight(uint256 snapshotId, address account) internal view returns (uint256) {
        return snapshots[snapshotId].weights[account];
    }

    function _snapshotFounderCount(uint256 snapshotId) internal view returns (uint256) {
        return snapshots[snapshotId].founderCount;
    }

    // Модуль Membership вызывает этот метод после одобрения предложения.
    function _transferVotes(address from, address to, uint256 amount) internal {
        _requireFounder(from);
        uint256 currentWeight = votingWeight[from];
        if (amount > currentWeight) revert InsufficientVotingWeight(from, amount);

        _addFounder(to, amount);
        uint256 remainingWeight = currentWeight - amount;
        votingWeight[from] = remainingWeight;
        if (remainingWeight == 0) {
            uint256 index = founderPosition[from] - 1;
            address lastFounder = founders[founders.length - 1];
            founders[index] = lastFounder;
            founderPosition[lastFounder] = index + 1;
            founders.pop();
            delete founderPosition[from];
        }
    }

    function _addFounder(address account, uint256 weight) private {
        if (account == address(0)) revert InvalidFounderAddress();
        if (weight == 0) revert InvalidVotingWeight();
        if (isFounder(account)) revert FounderAlreadyExists(account);

        founders.push(account);
        founderPosition[account] = founders.length;
        votingWeight[account] = weight;
    }
}
