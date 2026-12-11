// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "./DAOBase.sol";

abstract contract Membership is DAOBase {
    // Каждое предложение о передаче будет хранить идентификатор снимка из DAOBase.
    // После одобрения модуль вызовет _transferVotes.
}
