// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "./DAOBase.sol";

abstract contract Membership is DAOBase {
    error TransferNotFound(uint256 proposalId);
    error InvalidTransferDeadline(uint256 deadline);
    error TransferAlreadyClosed(uint256 proposalId);
    error TransferDeadlineReached(uint256 proposalId);
    error TransferDeadlinePending(uint256 proposalId);
    error NotInTransferSnapshot(uint256 proposalId, address voter);
    error TransferAlreadyVoted(uint256 proposalId, address voter);

    enum TransferStatus { Open, Executed, Expired, Conflict }

    struct TransferProposal {
        address sender;
        address recipient;
        uint256 amount;
        uint256 snapshotId;
        uint256 deadline;
        uint256 forWeight;
        uint256 againstWeight;
        TransferStatus status;
        mapping(address => bool) voted;
    }

    TransferProposal[] private proposals;

    event TransferProposed(
        uint256 indexed proposalId, address indexed sender, address indexed recipient,
        uint256 amount, uint256 snapshotId, uint256 deadline
    );
    event TransferVoted(uint256 indexed proposalId, address indexed voter, bool support, uint256 weight);
    event TransferClosed(uint256 indexed proposalId, TransferStatus status);

    function proposeTransfer(address recipient, uint256 amount, uint256 deadline)
        external returns (uint256 proposalId)
    {
        _requireFounder(msg.sender);
        if (recipient == address(0)) revert InvalidFounderAddress();
        if (isFounder(recipient)) revert FounderAlreadyExists(recipient);
        if (amount == 0) revert InvalidVotingWeight();
        if (amount > votingWeight[msg.sender]) revert InsufficientVotingWeight(msg.sender, amount);
        if (deadline <= block.timestamp) revert InvalidTransferDeadline(deadline);

        proposalId = proposals.length;
        TransferProposal storage proposal = proposals.push();
        proposal.sender = msg.sender;
        proposal.recipient = recipient;
        proposal.amount = amount;
        proposal.snapshotId = _createSnapshot();
        proposal.deadline = deadline;
        emit TransferProposed(proposalId, msg.sender, recipient, amount, proposal.snapshotId, deadline);
    }

    function voteTransfer(uint256 proposalId, bool support) external {
        TransferProposal storage proposal = _getOpenTransfer(proposalId);
        if (block.timestamp >= proposal.deadline) revert TransferDeadlineReached(proposalId);

        // Выбывший учредитель сохраняет право голоса в старом снимке.
        uint256 weight = _snapshotWeight(proposal.snapshotId, msg.sender);
        if (weight == 0) revert NotInTransferSnapshot(proposalId, msg.sender);
        if (proposal.voted[msg.sender]) revert TransferAlreadyVoted(proposalId, msg.sender);

        proposal.voted[msg.sender] = true;
        if (support) proposal.forWeight += weight;
        else proposal.againstWeight += weight;
        emit TransferVoted(proposalId, msg.sender, support, weight);

        // Без строгого большинства предложение остаётся открытым даже после последнего голоса.
        if (proposal.forWeight <= totalVotes / 2) return;

        // Другие предложения могли изменить состав или доступный остаток голосов.
        if (votingWeight[proposal.sender] < proposal.amount || isFounder(proposal.recipient)) {
            proposal.status = TransferStatus.Conflict;
        } else {
            _transferVotes(proposal.sender, proposal.recipient, proposal.amount);
            proposal.status = TransferStatus.Executed;
        }
        emit TransferClosed(proposalId, proposal.status);
    }

    function closeExpiredTransfer(uint256 proposalId) external {
        TransferProposal storage proposal = _getOpenTransfer(proposalId);
        if (block.timestamp < proposal.deadline) revert TransferDeadlinePending(proposalId);
        proposal.status = TransferStatus.Expired;
        emit TransferClosed(proposalId, proposal.status);
    }

    function getTransferProposal(uint256 proposalId) external view returns (
        address sender, address recipient, uint256 amount, uint256 snapshotId,
        uint256 deadline, uint256 forWeight, uint256 againstWeight, TransferStatus status
    ) {
        TransferProposal storage proposal = _getTransfer(proposalId);
        return (
            proposal.sender, proposal.recipient, proposal.amount, proposal.snapshotId,
            proposal.deadline, proposal.forWeight, proposal.againstWeight, proposal.status
        );
    }

    function hasTransferVoted(uint256 proposalId, address voter) external view returns (bool) {
        return _getTransfer(proposalId).voted[voter];
    }

    function _getTransfer(uint256 proposalId) private view returns (TransferProposal storage) {
        if (proposalId >= proposals.length) revert TransferNotFound(proposalId);
        return proposals[proposalId];
    }

    function _getOpenTransfer(uint256 proposalId) private view returns (TransferProposal storage proposal) {
        proposal = _getTransfer(proposalId);
        if (proposal.status != TransferStatus.Open) revert TransferAlreadyClosed(proposalId);
    }
}
