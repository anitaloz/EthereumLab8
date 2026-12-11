// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "../contracts/DAOBase.sol";
import {Voting} from "../contracts/Voting.sol";

contract VotingHarness is Voting {
    constructor(address[] memory founders, uint256[] memory weights) DAOBase(founders, weights) {}

    // Позволяет проверить снимки Voting до реализации Membership.
    function transferVotesForTest(address from, address to, uint256 amount) external {
        _transferVotes(from, to, amount);
    }
}
