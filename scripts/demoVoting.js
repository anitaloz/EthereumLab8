import { createInterface } from "node:readline";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

const menu = `
1. Учредители и их веса
2. Создать голосование
3. Список голосований
4. Проголосовать
5. Результаты голосования
6. Завершить голосование
7. Перемотать время
8. Выход
`;

const contractErrors = {
  "NotFounder(address)": "Создавать голосование может только действующий учредитель.",
  "PollNotFound(uint256)": "Голосование с таким ID не существует.",
  "InvalidPollOptionCount(uint256)": "Нужно указать от 2 до 10 вариантов.",
  "InvalidPollDeadline(uint256)": "Дедлайн должен быть позже времени блока.",
  "PollAlreadyFinalized(uint256)": "Голосование уже завершено.",
  "PollDeadlineReached(uint256)": "Дедлайн наступил. Приём голосов закрыт.",
  "PollDeadlinePending(uint256)": "Дедлайн ещё не наступил.",
  "NotInPollSnapshot(uint256,address)": "Этот адрес не имеет права голоса в данном снимке.",
  "PollAlreadyVoted(uint256,address)": "Этот учредитель уже проголосовал.",
  "InvalidPollOptionIndex(uint256)": "Варианта с таким номером нет.",
};

class InputError extends Error {}

function percentage(weight, total) {
  if (total === 0n) return "—";
  const hundredths = (weight * 10000n + total / 2n) / total;
  return `${hundredths / 100n},${String(hundredths % 100n).padStart(2, "0")}%`;
}

async function main() {
  const connection = await network.create({ network: "default" });
  let input;
  try {
    const web3 = new Web3(connection.provider);
    const accounts = await web3.eth.getAccounts();
    const founders = accounts.slice(0, 3);
    const { abi, bytecode } = await artifacts.readArtifact("DAO");
    const deployment = new web3.eth.Contract(abi).deploy({
      data: bytecode,
      arguments: [founders, [50, 30, 20]],
    });
    const from = founders[0];
    const gas = await deployment.estimateGas({ from });
    const dao = await deployment.send({ from, gas });

    input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    const lines = input[Symbol.asyncIterator]();
    // Итоги и варианты читаются из контракта. В сеансе хранятся только ID из событий.
    const pollIds = [];
    const errorMessages = new Map(Object.entries(contractErrors).map(([signature, message]) => [
      web3.eth.abi.encodeFunctionSignature(signature), message,
    ]));

    async function ask(prompt) {
      process.stdout.write(prompt);
      const { value, done } = await lines.next();
      return done ? null : value.trim();
    }

    async function readNumber(prompt, min, max = Number.MAX_SAFE_INTEGER) {
      const value = await ask(prompt);
      if (value === null) return null;
      const number = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
        throw new InputError(`Введите целое число от ${min} до ${max}.`);
      }
      return number;
    }

    async function blockTime() {
      return (await web3.eth.getBlock("latest")).timestamp;
    }

    function status(poll, now) {
      if (poll.finalized) return "завершено";
      if (now >= poll.deadline) return "дедлайн наступил, ожидает завершения";
      return `открыто, осталось ${poll.deadline - now} с`;
    }

    async function showFounders() {
      const count = await dao.methods.founderCount().call();
      for (let index = 0; index < count; index++) {
        const address = await dao.methods.founderAt(index).call();
        const weight = await dao.methods.votingWeight(address).call();
        console.log(`${index + 1}. ${address}, вес ${weight}`);
      }
    }

    async function chooseFounder() {
      await showFounders();
      const count = Number(await dao.methods.founderCount().call());
      const number = await readNumber("Номер учредителя: ", 1, count);
      return number === null ? null : dao.methods.founderAt(number - 1).call();
    }

    async function send(method, sender) {
      // Прямой RPC сохраняет данные ошибки Solidity для перевода сообщения.
      const gas = await connection.provider.request({
        method: "eth_estimateGas",
        params: [{ from: sender, to: dao.options.address, data: method.encodeABI() }],
      });
      return method.send({ from: sender, gas });
    }

    async function createPoll() {
      const creator = await chooseFounder();
      if (creator === null) return;
      const count = await readNumber("Количество вариантов (2–10): ", 2, 10);
      if (count === null) return;
      const options = [];
      for (let index = 0; index < count; index++) {
        const option = await ask(`Вариант ${index + 1}: `);
        if (option === null) return;
        if (!option) throw new InputError("Введите непустой текст варианта.");
        options.push(option);
      }
      const seconds = await readNumber("Время до окончания в секундах: ", 1);
      if (seconds === null) return;
      // Следующий блок может иметь метку времени на секунду позже текущего.
      const deadline = await blockTime() + BigInt(seconds) + 1n;
      const receipt = await send(dao.methods.createPoll(options, deadline), creator);
      const id = receipt.events.PollCreated.returnValues.pollId;
      pollIds.push(id);
      console.log(`Создано голосование #${id}, дедлайн ${deadline} (Unix, с).`);
    }

    async function listPolls() {
      if (pollIds.length === 0) console.log("Голосований пока нет.");
      const now = await blockTime();
      for (const id of pollIds) {
        const poll = await dao.methods.getPoll(id).call();
        console.log(`#${id} — ${poll.options.join(" / ")} — ${status(poll, now)}`);
      }
    }

    async function vote() {
      const id = await readNumber("ID голосования: ", 0);
      if (id === null) return;
      const poll = await dao.methods.getPoll(id).call();
      poll.options.forEach((option, index) => console.log(`${index + 1}. ${option}`));
      const option = await readNumber("Номер варианта: ", 1, poll.options.length);
      if (option === null) return;
      const voter = await chooseFounder();
      if (voter === null) return;
      const receipt = await send(dao.methods.vote(id, option - 1), voter);
      console.log(`Голос принят. Вес: ${receipt.events.PollVoted.returnValues.weight}.`);
      if (receipt.events.PollFinalized) console.log("Итог зафиксирован последним голосом.");
    }

    async function showResults() {
      const id = await readNumber("ID голосования: ", 0);
      if (id === null) return;
      const poll = await dao.methods.getPoll(id).call();
      const total = await dao.methods.totalVotes().call();
      const cast = poll.optionWeights.reduce((sum, weight) => sum + weight, 0n);
      console.log(`#${id} — ${status(poll, await blockTime())}. Проголосовало адресов: ${poll.voterCount}.`);
      console.log(`Подано ${cast} из ${total} весовых голосов.`);
      poll.options.forEach((option, index) => {
        const weight = poll.optionWeights[index];
        console.log(`${index + 1}. ${option}: вес ${weight}, ${percentage(weight, cast)} от поданных, ${percentage(weight, total)} от общего веса.`);
      });
      if (poll.finalized) {
        console.log(poll.hasWinner ? `Победитель: ${poll.options[poll.winnerIndex]}.` : "Победителя нет.");
      }
    }

    async function finalizePoll() {
      const id = await readNumber("ID голосования: ", 0);
      if (id === null) return;
      // Финализация доступна и адресу, который не входит в состав DAO.
      await send(dao.methods.finalizePoll(id), accounts[3]);
      console.log(`Голосование #${id} завершено.`);
    }

    async function advanceTime() {
      const seconds = await readNumber("На сколько секунд перемотать время: ", 1, 31536000);
      if (seconds === null) return;
      const target = await blockTime() + BigInt(seconds);
      if (target > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new InputError("Запрошенное время выходит за поддерживаемый диапазон.");
      }
      await connection.provider.request({
        method: "evm_setNextBlockTimestamp", params: [Number(target)],
      });
      await connection.provider.request({ method: "evm_mine", params: [] });
      console.log(`Время блока: ${await blockTime()} (Unix, с).`);
    }

    const actions = [showFounders, createPoll, listPolls, vote, showResults, finalizePoll, advanceTime];
    console.log(`DAO развёрнут в локальной сети Hardhat: ${dao.options.address}`);
    while (true) {
      console.log(menu);
      const choice = await ask("Выберите пункт: ");
      if (choice === null || choice === "8") break;
      try {
        if (!/^[1-7]$/.test(choice)) throw new InputError("Введите номер пункта от 1 до 8.");
        await actions[Number(choice) - 1]();
      } catch (error) {
        let message = error instanceof InputError ? error.message : undefined;
        for (let cause = error; cause && !message; cause = cause.cause) {
          const data = typeof cause.data === "string" ? cause.data : cause.data?.data;
          message = errorMessages.get(data?.slice(0, 10));
        }
        console.error(`Ошибка: ${message ?? "Локальный RPC отклонил операцию."}`);
      }
    }
    console.log("Сеанс завершён.");
  } finally {
    input?.close();
    await connection.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`Не удалось запустить демонстрацию DAO: ${error.message}`);
  process.exitCode = 1;
}
