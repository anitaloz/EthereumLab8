// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {DAOBase} from "./DAOBase.sol";

abstract contract Voting is DAOBase {
    // Каждое голосование будет хранить идентификатор снимка из DAOBase.
    // Правила голосования и подведения итогов описаны в AGENTS.md.
}
