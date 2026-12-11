// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "./DAOBase.sol";
import {Voting} from "./Voting.sol";
import {Membership} from "./Membership.sol";

contract DAO is Voting, Membership {
    // Общий конструктор инициализирует единственный набор данных об учредителях.
    constructor(address[] memory initialFounders, uint256[] memory initialWeights)
        DAOBase(initialFounders, initialWeights)
    {}
}
