// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "./DAOBase.sol";

abstract contract Voting is DAOBase {
    error PollNotFound(uint256 pollId);
    error InvalidPollOptionCount(uint256 count);
    error InvalidPollDeadline(uint256 deadline);
    error PollAlreadyFinalized(uint256 pollId);
    error PollDeadlineReached(uint256 pollId);
    error PollDeadlinePending(uint256 pollId);
    error NotInPollSnapshot(uint256 pollId, address voter);
    error PollAlreadyVoted(uint256 pollId, address voter);
    error InvalidPollOptionIndex(uint256 optionIndex);

    struct Poll {
        uint256 snapshotId;
        uint256 deadline;
        uint256 voterCount;
        string[] options;
        uint256[] optionWeights;
        bool finalized;
        bool hasWinner;
        uint256 winnerIndex;
        mapping(address => bool) voted;
    }

    Poll[] private polls;

    event PollCreated(uint256 indexed pollId, address indexed creator, uint256 snapshotId, uint256 deadline);
    event PollVoted(uint256 indexed pollId, address indexed voter, uint256 optionIndex, uint256 weight);
    event PollFinalized(uint256 indexed pollId, bool hasWinner, uint256 winnerIndex);

    function createPoll(string[] calldata options, uint256 deadline) external returns (uint256 pollId) {
        _requireFounder(msg.sender);
        if (options.length < 2 || options.length > 10) revert InvalidPollOptionCount(options.length);
        if (deadline <= block.timestamp) revert InvalidPollDeadline(deadline);

        pollId = polls.length;
        Poll storage poll = polls.push();
        poll.snapshotId = _createSnapshot();
        poll.deadline = deadline;
        for (uint256 i = 0; i < options.length; i++) {
            poll.options.push(options[i]);
            poll.optionWeights.push(0);
        }
        emit PollCreated(pollId, msg.sender, poll.snapshotId, deadline);
    }

    function vote(uint256 pollId, uint256 optionIndex) external {
        Poll storage poll = _getPoll(pollId);
        if (poll.finalized) revert PollAlreadyFinalized(pollId);
        if (block.timestamp >= poll.deadline) revert PollDeadlineReached(pollId);

        uint256 weight = _snapshotWeight(poll.snapshotId, msg.sender);
        if (weight == 0) revert NotInPollSnapshot(pollId, msg.sender);
        if (poll.voted[msg.sender]) revert PollAlreadyVoted(pollId, msg.sender);
        if (optionIndex >= poll.options.length) revert InvalidPollOptionIndex(optionIndex);

        poll.voted[msg.sender] = true;
        poll.voterCount++;
        poll.optionWeights[optionIndex] += weight;
        emit PollVoted(pollId, msg.sender, optionIndex, weight);

        if (poll.voterCount == _snapshotFounderCount(poll.snapshotId)) {
            _finalizePoll(pollId, poll);
        }
    }

    function finalizePoll(uint256 pollId) external {
        Poll storage poll = _getPoll(pollId);
        if (poll.finalized) revert PollAlreadyFinalized(pollId);
        if (block.timestamp < poll.deadline) revert PollDeadlinePending(pollId);
        _finalizePoll(pollId, poll);
    }

    function getPoll(uint256 pollId) external view returns (
        uint256 snapshotId,
        uint256 deadline,
        uint256 voterCount,
        string[] memory options,
        uint256[] memory optionWeights,
        bool finalized,
        bool hasWinner,
        uint256 winnerIndex
    ) {
        Poll storage poll = _getPoll(pollId);
        return (
            poll.snapshotId, poll.deadline, poll.voterCount, poll.options,
            poll.optionWeights, poll.finalized, poll.hasWinner, poll.winnerIndex
        );
    }

    function hasPollVoted(uint256 pollId, address voter) external view returns (bool) {
        return _getPoll(pollId).voted[voter];
    }

    function _getPoll(uint256 pollId) private view returns (Poll storage poll) {
        if (pollId >= polls.length) revert PollNotFound(pollId);
        return polls[pollId];
    }

    function _finalizePoll(uint256 pollId, Poll storage poll) private {
        uint256 highestWeight;
        uint256 winnerIndex;
        bool hasWinner;
        for (uint256 i = 0; i < poll.optionWeights.length; i++) {
            uint256 weight = poll.optionWeights[i];
            // Новый максимум снимает прежнюю ничью, равный максимум восстанавливает её.
            if (weight > highestWeight) {
                highestWeight = weight;
                winnerIndex = i;
                hasWinner = true;
            } else if (weight == highestWeight) {
                hasWinner = false;
            }
        }

        poll.finalized = true;
        poll.hasWinner = hasWinner;
        if (hasWinner) poll.winnerIndex = winnerIndex;
        emit PollFinalized(pollId, hasWinner, poll.winnerIndex);
    }
}
