# Лабораторная работа № 8. Проверка DAO в Ethereum Sepolia

[Контракт 0x79D184a3EFcEf29882ceBe8C0f469A79e9e66699](https://sepolia.etherscan.io/address/0x79D184a3EFcEf29882ceBe8C0f469A79e9e66699)

Состояние на блоке 12334483 от 2026-12-14T07:32:00.000Z (UTC).
Веса по порядку аккаунтов — 40/30/10/20. Сумма 100, totalVotes = 100.

| Проверка | Результат | Квитанция |
|---|---|---|
| Начальное распределение 50/30/20/0 | Подтверждено | [12334210](https://sepolia.etherscan.io/tx/0x644a19416e4a5cbcf21df8f10a4260712c29c486fe5f6bd8ac60c5fe1f8c552d) |
| Все три учредителя проголосовали, победа 70/30 | Подтверждено | [12334381](https://sepolia.etherscan.io/tx/0x3382f54c68f76137375f497b3933f483ae7ca690d14301d7d4007693448fb41e) |
| Итог по сроку при одном голосе, счёт 0/30 | Подтверждено | [12334483](https://sepolia.etherscan.io/tx/0xa40267e5737bad8754f1f818e0645445aa2feceb3a99b36b249cd9e9b5cd23d6) |
| Ровно 50% оставляют полную передачу открытой | Подтверждено | [12334384](https://sepolia.etherscan.io/tx/0x614c25ef13d7a17fb6971ff85347b74f95a13c280fb452bf2d9bb1b4b55c1c52) |
| 80% одобряют полную передачу 20 голосов | Подтверждено | [12334385](https://sepolia.etherscan.io/tx/0xf4ab271474ac46435e98a9e7af68d2653a4d97d17bf4474048246b1e56c0d89a) |
| Конфликт из-за занятого адреса | Подтверждено | [12334387](https://sepolia.etherscan.io/tx/0xd785603c7d3ecc6f50cc9f05e1fb28393d95608742e7fba87efe7758c7a4b29b) |
| Частичная передача 10 голосов | Подтверждено | [12334391](https://sepolia.etherscan.io/tx/0xcd344b1752360d1e447da1d74225d6e8627ddde7988324dead37e398d0f7a7f4) |
| Закрытие просроченной передачи | Подтверждено | [12334377](https://sepolia.etherscan.io/tx/0x49e608748892c6f7c7f51875ef6a6b6534c55caa50b4edbc699b8a2f5580adb4) |
| Сумма весов на момент отчёта | 100 из 100 | [Блок](https://sepolia.etherscan.io/block/12334483) |

## Подтверждённые операции

Номер блока ведёт на квитанцию транзакции. Состояние указано на конец соответствующего блока.

| Метод | Результат | Блок | gasLimit | gasUsed | Цена, gwei | Комиссия, Sepolia ETH |
|---|---|---|---:|---:|---:|---:|
| deploy | 50/30/20/0 | [12334210](https://sepolia.etherscan.io/tx/0x644a19416e4a5cbcf21df8f10a4260712c29c486fe5f6bd8ac60c5fe1f8c552d) | 18238973 | 18094201 | 0.000955668 | 0.000017292048881268 |
| createPoll | № 0, 0/0 | [12334220](https://sepolia.etherscan.io/tx/0x085b75e0620ce8c8c19dc030151b54581dc6335afea6ecaad4270f022f2a6cba) | 1268635 | 1257488 | 0.000889684 | 0.000001118766953792 |
| proposeTransfer | № 0, Open, за/против 0/0 | [12334222](https://sepolia.etherscan.io/tx/0x6637ca04186452222b1b850091d18f5d1e60d1d94b52a9b703776fb3f22de56d) | 1152992 | 1152755 | 0.000865023 | 0.000000997159588365 |
| proposeTransfer | № 1, Open, за/против 0/0 | [12334223](https://sepolia.etherscan.io/tx/0x5424d036fa3194c1163b3c72c62d0d6ac900b6dd99439c43ca537706f6c531eb) | 1064374 | 1054835 | 0.000909102 | 0.00000095895260817 |
| proposeTransfer | № 2, Open, за/против 0/0 | [12334224](https://sepolia.etherscan.io/tx/0xc35c2dc9f1cd468be9c76c1f70fd03b5fdfc53884c1207a7c8d02b76e86a32ea) | 1064374 | 1054835 | 0.000971402 | 0.00000102466882867 |
| closeExpiredTransfer | № 2, Expired, за/против 0/0, веса 50/30/20/0 | [12334377](https://sepolia.etherscan.io/tx/0x49e608748892c6f7c7f51875ef6a6b6534c55caa50b4edbc699b8a2f5580adb4) | 133511 | 132403 | 0.00087436 | 0.00000011576788708 |
| vote | № 0, 50/0 | [12334378](https://sepolia.etherscan.io/tx/0x26b2089f0f7cf457815c897c7ce455e266a41ad8d5ae12dadf857692d87b5782) | 373625 | 369525 | 0.000895806 | 0.00000033102271215 |
| vote | № 0, 50/30 | [12334379](https://sepolia.etherscan.io/tx/0x29416de9116a89848cf5d8fd1c7c36cb27f85f4ed9eddc00d290410e6f1c8c95) | 274940 | 271617 | 0.000931532 | 0.000000253019927244 |
| vote | № 0, 70/30, итог | [12334381](https://sepolia.etherscan.io/tx/0x3382f54c68f76137375f497b3933f483ae7ca690d14301d7d4007693448fb41e) | 293074 | 289608 | 0.000852239 | 0.000000246815232312 |
| proposeTransfer | № 3, Open, за/против 0/0 | [12334382](https://sepolia.etherscan.io/tx/0xab4cfd0db5ce74ab8546e3be44d2d3452c43a4f0c11b4ddc5ff7e18e76c2eb00) | 1064374 | 1054835 | 0.000899225 | 0.000000948534002875 |
| voteTransfer | № 3, Open, за/против 0/20 | [12334383](https://sepolia.etherscan.io/tx/0xa6ed410453c9dc83486dc85b430a994c8b40c8962ad89511513f8e1096c9ecd3) | 258032 | 254842 | 0.000984311 | 0.000000250843783862 |
| voteTransfer | № 3, Open, за/против 50/20 | [12334384](https://sepolia.etherscan.io/tx/0x614c25ef13d7a17fb6971ff85347b74f95a13c280fb452bf2d9bb1b4b55c1c52) | 256038 | 252864 | 0.00096568 | 0.00000024418570752 |
| voteTransfer | № 3, Executed, за/против 80/20, веса 50/30/0/20 | [12334385](https://sepolia.etherscan.io/tx/0xf4ab271474ac46435e98a9e7af68d2653a4d97d17bf4474048246b1e56c0d89a) | 561365 | 513758 | 0.000982769 | 0.000000504905435902 |
| voteTransfer | № 0, Open, за/против 20/0 | [12334386](https://sepolia.etherscan.io/tx/0xcae05fb3698339d3c34e0f4413123f166fab57e8a3ba65e99abfe41c6aaa55e2) | 256026 | 252852 | 0.001014836 | 0.000000256603312272 |
| voteTransfer | № 0, Conflict, за/против 70/0, веса 50/30/0/20 | [12334387](https://sepolia.etherscan.io/tx/0xd785603c7d3ecc6f50cc9f05e1fb28393d95608742e7fba87efe7758c7a4b29b) | 279155 | 275799 | 0.000996332 | 0.000000274787369268 |
| proposeTransfer | № 4, Open, за/против 0/0 | [12334388](https://sepolia.etherscan.io/tx/0xb0b446024a10b54a65e6c86feba953619002bddf18f33dc8913b57f2b3718888) | 1064374 | 1054835 | 0.000976345 | 0.000001029882878075 |
| voteTransfer | № 4, Open, за/против 50/0 | [12334390](https://sepolia.etherscan.io/tx/0x07091a6540efd21cf2d5bbc572553f93c6548f815b589ba34d19784dc41cfa7e) | 256038 | 252864 | 0.000899253 | 0.000000227388710592 |
| voteTransfer | № 4, Executed, за/против 80/0, веса 40/30/10/20 | [12334391](https://sepolia.etherscan.io/tx/0xcd344b1752360d1e447da1d74225d6e8627ddde7988324dead37e398d0f7a7f4) | 634503 | 628349 | 0.000949531 | 0.000000596636854319 |
| createPoll | № 1, 0/0 | [12334460](https://sepolia.etherscan.io/tx/0x48570592a68d9bda095ee9ee46b9bc7dfcb7e181f29be62b7535bf2c392ca73f) | 1295343 | 1283985 | 0.000997338 | 0.00000128056703193 |
| vote | № 1, 0/30 | [12334461](https://sepolia.etherscan.io/tx/0x2545554094a128bea8da20ebbacae74b06c3e1b9b65e4fedfb5d461c05d51d4c) | 373649 | 369549 | 0.000978943 | 0.000000361767406707 |
| finalizePoll | № 1, 0/30, итог | [12334483](https://sepolia.etherscan.io/tx/0xa40267e5737bad8754f1f818e0645445aa2feceb3a99b36b249cd9e9b5cd23d6) | 253306 | 250153 | 0.000841318 | 0.000000210458221654 |

Всего операций в журнале — 21. Расход газа — 30121952. Комиссия — 0.000028524783334027 Sepolia ETH.

Комиссия равна gasUsed × effectiveGasPrice. gasLimit задаёт верхнюю границу расхода. В таблице приведён фактический gasUsed из квитанции каждой операции.

В локальной репетиции деплой потребовал 2 641 785 единиц газа, в Sepolia — 18 094 201. В контрольном eth_call одинаковый фрагмент с одной записью из нуля в единицу потребовал 22 108 единиц в Hardhat и 110 028 в Sepolia на блоке 12334224. В измерение включены вспомогательные инструкции. Изменения стоимости хранения данных и байткода описаны в [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037). DAO записывает веса и снимки в хранилище. Контрольный опыт подтверждает разницу тарификации, но не раскладывает весь расход деплоя по операциям.

## Диагностика against

Исторический eth_call для voteTransfer(2, false) от второго учредителя вернул TransferNotFound(2) на блоке 12334223, прошёл на 12334224 и вернул TransferDeadlineReached(2) на 12334236. Это симуляции. Первоначальный ответ RPC не сохранился, поэтому точную причину первого CALL_EXCEPTION установить нельзя.
