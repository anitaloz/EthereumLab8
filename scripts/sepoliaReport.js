import { formatEther, formatUnits } from "ethers";

// Ссылки берём только из проверенных квитанций. Каждый результат привязан к блоку.
export async function buildReport({ dao, journal, addresses, block, explorer }) {
  const snapshot = { blockTag: block.number };
  async function weights(at) {
    const values = [];
    for (const address of addresses) values.push(await dao.votingWeight(address, at));
    return values;
  }
  const current = await weights(snapshot);
  const sum = current.reduce((a, b) => a + b);
  const total = await dao.totalVotes(snapshot);
  const cases = new Map([
    ["Начальное распределение 50/30/20/0", null],
    ["Все три учредителя проголосовали, победа 70/30", null],
    ["Итог по сроку при одном голосе, счёт 0/30", null],
    ["Ровно 50% оставляют полную передачу открытой", null],
    ["80% одобряют полную передачу 20 голосов", null],
    ["Конфликт из-за занятого адреса", null],
    ["Частичная передача 10 голосов", null],
    ["Закрытие просроченной передачи", null],
  ]);
  const checks = [...cases.keys()];
  const rows = [];
  let gas = 0n, cost = 0n;
  const entries = [...journal.values()].sort((a, b) =>
    a.receipt.blockNumber - b.receipt.blockNumber || a.receipt.index - b.receipt.index);
  for (const { tx, receipt: r } of entries) {
    const link = "[" + r.blockNumber + "](" + explorer + "tx/" + r.hash + ")";
    const at = { blockTag: r.blockNumber };
    const events = r.logs.filter(l => l.address === dao.target).map(l => dao.interface.parseLog(l));
    const event = name => events.find(e => e?.name === name)?.args;
    const method = tx.to ? dao.interface.parseTransaction(tx).name : "deploy";
    const poll = event("PollCreated") ?? event("PollVoted") ?? event("PollFinalized");
    const transfer = event("TransferProposed") ?? event("TransferVoted") ?? event("TransferClosed");
    let result = "";
    if (!tx.to) {
      result = (await weights(at)).join("/");
      if (result === "50/30/20/0") cases.set(checks[0], link);
    } else if (poll) {
      const state = await dao.getPoll(poll.pollId, at);
      const scores = state.optionWeights.join("/");
      result = "№ " + poll.pollId + ", " + scores;
      if (event("PollFinalized") && state.finalized && state.hasWinner) {
        result += ", итог";
        if (method === "vote" && state.voterCount === 3n && scores === "70/30") cases.set(checks[1], link);
        if (method === "finalizePoll" && state.voterCount === 1n && scores === "0/30") cases.set(checks[2], link);
      }
    } else if (transfer) {
      const state = await dao.getTransferProposal(transfer.proposalId, at);
      result = "№ " + transfer.proposalId + ", " + ["Open", "Executed", "Expired", "Conflict"][state.status]
        + ", за/против " + state.forWeight + "/" + state.againstWeight;
      if (state.amount === 20n && state.forWeight === 50n && state.status === 0n
        && (await weights(at)).join("/") === "50/30/20/0") cases.set(checks[3], link);
      if (event("TransferClosed")) {
        const after = (await weights(at)).join("/");
        result += ", веса " + after;
        if (state.status === 1n && state.amount === 20n && state.forWeight === 80n
          && after === "50/30/0/20") cases.set(checks[4], link);
        if (state.status === 3n && after === "50/30/0/20" && await dao.isFounder(state.recipient, at)) cases.set(checks[5], link);
        if (state.status === 1n && state.amount === 10n && after === "40/30/10/20") cases.set(checks[6], link);
        if (state.status === 2n) cases.set(checks[7], link);
      }
    }
    const paid = r.gasUsed * r.gasPrice;
    gas += r.gasUsed;
    cost += paid;
    rows.push([method, result, link, tx.gasLimit, r.gasUsed, formatUnits(r.gasPrice, 9), formatEther(paid)]);
  }
  const lines = [
    "# Лабораторная работа № 8. Проверка DAO в Ethereum Sepolia",
    "",
    "[Контракт " + dao.target + "](" + explorer + "address/" + dao.target + ")",
    "",
    "Состояние на блоке " + block.number + " от " + new Date(block.timestamp * 1000).toISOString() + " (UTC).",
    "Веса по порядку аккаунтов — " + current.join("/") + ". Сумма " + sum + ", totalVotes = " + total + ".",
    "",
    "| Проверка | Результат | Квитанция |",
    "|---|---|---|",
    ...[...cases].map(([label, link]) => "| " + label + " | " + (link ? "Подтверждено" : "Нет подтверждения в журнале") + " | " + (link ?? "—") + " |"),
    "| Сумма весов на момент отчёта | " + (sum === total && total === 100n ? "100 из 100" : "Требуется проверка") + " | [Блок](" + explorer + "block/" + block.number + ") |",
    "",
    "## Подтверждённые операции",
    "",
    "Номер блока ведёт на квитанцию транзакции. Состояние указано на конец соответствующего блока.",
    "",
    "| Метод | Результат | Блок | gasLimit | gasUsed | Цена, gwei | Комиссия, Sepolia ETH |",
    "|---|---|---|---:|---:|---:|---:|",
    ...rows.map(row => "| " + row.join(" | ") + " |"),
    "",
    "Всего операций в журнале — " + rows.length + ". Расход газа — " + gas + ". Комиссия — " + formatEther(cost) + " Sepolia ETH.",
    "",
    "Комиссия равна gasUsed × effectiveGasPrice. gasLimit задаёт верхнюю границу расхода. В таблице приведён фактический gasUsed из квитанции каждой операции.",
    "",
    "В локальной репетиции деплой потребовал 2 641 785 единиц газа, в Sepolia — 18 094 201. В контрольном eth_call одинаковый фрагмент с одной записью из нуля в единицу потребовал 22 108 единиц в Hardhat и 110 028 в Sepolia на блоке 12334224. В измерение включены вспомогательные инструкции. Изменения стоимости хранения данных и байткода описаны в [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037). DAO записывает веса и снимки в хранилище. Контрольный опыт подтверждает разницу тарификации, но не раскладывает весь расход деплоя по операциям.",
    "",
    "## Диагностика against",
    "",
    "Исторический eth_call для voteTransfer(2, false) от второго учредителя вернул TransferNotFound(2) на блоке 12334223, прошёл на 12334224 и вернул TransferDeadlineReached(2) на 12334236. Это симуляции. Первоначальный ответ RPC не сохранился, поэтому точную причину первого CALL_EXCEPTION установить нельзя.",
    "",
  ];
  return lines.join("\n");
}
