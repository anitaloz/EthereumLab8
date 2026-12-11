# Разработка EthereumDAO

## Задание № 8

Команда из двух студентов реализует DAO с начальным распределением голосов, взвешенным голосованием за один вариант из списка и передачей части или всех голосов новому учредителю. Передача допускается при одобрении строго более половины общего веса. Напишите локальные тесты, разверните один контракт DAO в тестовой сети Ethereum, выполните тестовые операции и найдите адрес контракта в обозревателе блокчейна. Для команды из двух человек веб-интерфейс опускается. Для взаимодействия используйте JavaScript и Web3.js. Методичка также указывает MetaMask и сервер Geth.

## Архитектура и зоны ответственности

- `DAOBase.sol` хранит текущие веса, список адресов, неизменяемый общий вес и снимки. Изменения общей основы согласуют оба студента.
- Студент 1 работает в `feature/voting` над `Voting.sol` и `test/Voting.js`.
- Студент 2 работает в `feature/membership` над `Membership.sol` и `test/Membership.js`.
- `DAO.sol` наследует оба модуля и один раз вызывает конструктор DAOBase. Интеграцию, тесты `test/DAO.js` и развёртывание студенты проверяют вместе.

Создайте обе ветки от одного коммита с этой основой. Изменения общего интерфейса сначала согласуйте и внесите в общую ветку, затем подтяните в обе рабочие ветки. Храните состояние каждого вида голосований в его модуле. Для публичных методов и событий используйте разные имена для обычных голосований и предложений о передаче. Перед слиянием запускайте компиляцию и тесты. Используйте `npm.cmd` и `npx.cmd` в PowerShell. Комментируйте на русском языке проверки и правила, смысл которых трудно вывести из кода. Ключи и файлы `.env` держите вне Git.

## Общий интерфейс

| Метод | Назначение |
|---|---|
| `DAO(address[] initialFounders, uint256[] initialWeights)` | Назначает адресам положительные веса по соответствующим индексам и фиксирует сумму. |
| `totalVotes()`, `votingWeight(address)`, `isFounder(address)` | Возвращают общий вес, текущий вес адреса и текущее право участия в DAO. |
| `founderCount()`, `founderAt(uint256)` | Перечисляют текущих учредителей. Индексы могут измениться после выбытия. |
| `_requireFounder(address)` | Проверяет текущее членство, например при создании голосования. |
| `_createSnapshot() returns (uint256)` | Копирует текущие веса и число учредителей. Каждый модуль сохраняет возвращённый ID в своей записи. ID начинается с нуля. |
| `_snapshotWeight(uint256 snapshotId, address account)` | Возвращает вес адреса в снимке. Нулевой вес означает отсутствие права голоса в этой записи. |
| `_snapshotFounderCount(uint256 snapshotId)` | Возвращает число адресов с правом голоса на момент создания записи. |
| `_transferVotes(address from, address to, uint256 amount)` | Меняет только текущий состав и веса. Вызывается модулем Membership после одобрения с проверкой однократного исполнения. |

Участник со снимком может проголосовать один раз с зафиксированным весом, даже если его текущий вес обнулился. Новый учредитель получает право голоса в новых снимках. Копирование снимка требует линейных затрат газа по числу учредителей и рассчитано на учебный состав.

## Voting

Любой действующий учредитель может создать голосование с 2–10 вариантами и дедлайном в будущем. Каждый адрес из снимка один раз выбирает один вариант. Голос изменить нельзя. Побеждает вариант с наибольшим суммарным весом. При равенстве наибольших весов или отсутствии голосов победителя нет.

Дедлайн задаётся меткой Unix в секундах. При `block.timestamp >= deadline` голосование прекращается. Последний голос участника снимка фиксирует итог в той же транзакции. После дедлайна любой адрес может вызвать `finalizePoll` для открытого голосования. Запись итога по времени требует транзакции.

```solidity
function createPoll(string[] calldata options, uint256 deadline) external returns (uint256 pollId);
function vote(uint256 pollId, uint256 optionIndex) external;
function finalizePoll(uint256 pollId) external;
function getPoll(uint256 pollId) external view returns (
    uint256 snapshotId, uint256 deadline, uint256 voterCount,
    string[] memory options, uint256[] memory optionWeights,
    bool finalized, bool hasWinner, uint256 winnerIndex
);
function hasPollVoted(uint256 pollId, address voter) external view returns (bool);

event PollCreated(uint256 indexed pollId, address indexed creator, uint256 snapshotId, uint256 deadline);
event PollVoted(uint256 indexed pollId, address indexed voter, uint256 optionIndex, uint256 weight);
event PollFinalized(uint256 indexed pollId, bool hasWinner, uint256 winnerIndex);
```

`Poll` хранит поля из `getPoll` и `mapping(address => bool) voted`. `voterCount` считает проголосовавшие адреса. Массивы вариантов и весов используют одинаковые индексы с нуля. До финализации и при отсутствии победителя `hasWinner` равен `false`, а `winnerIndex` равен нулю. Событие `PollFinalized` выпускается при любом способе финализации.

## Membership

Предложение создаёт владелец передаваемых голосов. Получатель должен быть ненулевым адресом без текущего веса. Сумма положительна и покрывается текущим весом отправителя. Передать можно часть или все голоса. Участник снимка один раз голосует за или против с весом из снимка. Предложение требует дедлайн в будущем.

При `forWeight > totalVotes / 2` до дедлайна передача выполняется в транзакции решающего голоса. До исполнения повторно проверяются текущий вес отправителя и статус получателя. Если веса уже не хватает или получатель уже стал учредителем, предложение закрывается со статусом `Conflict` без изменения весов. Допускаются несколько открытых предложений. Каждое исполнение сохраняет общий вес.

При `block.timestamp >= deadline` голоса и передача запрещены. Любой адрес может вызвать `closeExpiredTransfer` для открытого просроченного предложения. Оно получает статус `Expired` без передачи. Пока порог не достигнут, предложение остаётся открытым до дедлайна, в том числе если все участники уже проголосовали.

```solidity
enum TransferStatus { Open, Executed, Expired, Conflict }

function proposeTransfer(address recipient, uint256 amount, uint256 deadline)
    external returns (uint256 proposalId);
function voteTransfer(uint256 proposalId, bool support) external;
function closeExpiredTransfer(uint256 proposalId) external;
function getTransferProposal(uint256 proposalId) external view returns (
    address sender, address recipient, uint256 amount, uint256 snapshotId,
    uint256 deadline, uint256 forWeight, uint256 againstWeight, TransferStatus status
);
function hasTransferVoted(uint256 proposalId, address voter) external view returns (bool);

event TransferProposed(
    uint256 indexed proposalId, address indexed sender, address indexed recipient,
    uint256 amount, uint256 snapshotId, uint256 deadline
);
event TransferVoted(uint256 indexed proposalId, address indexed voter, bool support, uint256 weight);
event TransferClosed(uint256 indexed proposalId, TransferStatus status);
```

`TransferProposal` хранит поля из `getTransferProposal` и `mapping(address => bool) voted`. `support = true` означает голос за, `false` — против. `TransferClosed` выпускается при исполнении, истечении или конфликте. Отдельного публичного вызова для исполнения нет.

Каждый модуль хранит записи в собственном массиве. ID начинается с нуля, а методы отклоняют несуществующие ID. Снимки хранятся в DAOBase. Для общей основы используйте только локальный `test/DAOBaseHarness.sol`. В тестнет развёртывается `DAO`.

В тестах модулей покройте ровно 50%, повторный голос, граничное время дедлайна, полную передачу, старый снимок после передачи и конфликт предложений.
