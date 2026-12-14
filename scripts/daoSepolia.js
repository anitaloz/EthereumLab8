import assert from "node:assert/strict";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  BrowserProvider, Contract, ContractFactory, JsonRpcProvider, Wallet,
  formatEther, formatUnits, getAddress, keccak256, parseEther,
} from "ethers";
import { readPassword } from "./createTestAccounts.js";
import { buildReport } from "./sepoliaReport.js";

const mode = process.argv[2] ?? "status";
const local = ["local", "local-expired"].includes(mode);
const approved = ["resume", "test"].includes(mode) && process.argv[3] === "--send-sepolia" && process.argv.length === 4;
const target = "0x79D184a3EFcEf29882ceBe8C0f469A79e9e66699";
const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/DAO.sol/DAO.json", import.meta.url)));
const factory = new ContractFactory(artifact.abi, artifact.bytecode);
const abi = factory.interface;
const journal = new Map();
let dao, fee = 0n, lastBlock = 0;
const chainId = local ? 31337n : 11155111n;
const directory = join(homedir(), ".dao-sepolia");
const explorer = "https://sepolia.etherscan.io/";
const feeLimit = 5_000_000_000n;
const weights = [50, 30, 20];
const gas = [0n, 0n, 0n];
let provider, archive, connection, addresses, signers;
let step = "подготовка";

function requireCondition(condition, message) {
  if (!condition) throw new Error(message, { cause: "public" });
}

async function checkChain() {
  const actual = BigInt(await provider.send("eth_chainId", []));
  requireCondition(actual === chainId, "Неверная сеть. Отправка запрещена.");
}

// Повторяем только чтение. В ошибках не выводим URL, заголовки и тело запроса.
class SepoliaProvider extends JsonRpcProvider {
  async send(method, params) {
    const read = ["eth_call", "eth_getTransactionByHash", "eth_getTransactionReceipt",
      "eth_getBlockByNumber", "eth_chainId", "eth_getBalance", "eth_blockNumber"].includes(method);
    if (!read) return super.send(method, params);
    for (let attempt = 0; ; attempt++) {
      try {
        return await super.send(method, params);
      } catch (error) {
        const status = Number(error.response?.statusCode);
        const transient = [408, 429, 500, 502, 503, 504].includes(status)
          || (!status && ["TIMEOUT", "NETWORK_ERROR", "SERVER_ERROR"].includes(error.code));
        if (!transient && error.code !== "SERVER_ERROR") throw error;
        const tag = method === "eth_call" ? params[1] : undefined;
        const block = /^0x[0-9a-f]+$/i.test(tag) ? " блок " + Number(tag) : "";
        const fn = method === "eth_call" && params[0]?.data ? abi.getFunction(params[0].data.slice(0, 10)) : null;
        console.error(method, fn?.name || "", block, status ? "HTTP " + status : error.code);
        // Резервный RPC получает только публичный запрос чтения конкретного блока DAO.
        if (block && fn?.stateMutability === "view" && params[0].to?.toLowerCase() === target.toLowerCase()
          && (status === 403 || (transient && attempt === 3))) {
          archive ??= new JsonRpcProvider("https://sepolia.drpc.org", undefined, { batchMaxCount: 1 });
          assert.equal(BigInt(await archive.send("eth_chainId", [])), 11155111n);
          const primary = await super.send("eth_getBlockByNumber", [tag, false]);
          const backup = await archive.send("eth_getBlockByNumber", [tag, false]);
          assert.ok(primary?.hash && primary.hash === backup?.hash);
          console.log("Чтение через резервный RPC Sepolia", Number(tag));
          return archive.send("eth_call", [{ to: target, data: params[0].data }, tag]);
        }
        if (!transient || attempt >= 3) throw error;
        await sleep(1000 * 2 ** attempt);
      }
    }
  }
}

async function setup() {
  if (local) {
    const { network } = await import("hardhat");
    connection = await network.create();
    provider = new BrowserProvider(connection.provider, undefined, { cacheTimeout: -1 });
    await checkChain();
    const wallets = Array.from({ length: 4 }, () => Wallet.createRandom().connect(provider));
    addresses = wallets.map((wallet) => wallet.address);
    signers = wallets.slice(0, 3);
    for (const signer of signers) {
      await provider.send("hardhat_setBalance", [signer.address, "0x" + parseEther("1").toString(16)]);
    }
    return;
  }

  requireCondition(approved || (["check", "status", "report", "diagnose", "test", "resume"].includes(mode)
    && process.argv.length <= 3), "Режимы: local, local-expired, check, status, diagnose, report, test, resume. Повторный деплой отключён.");
  const url = process.env.SEPOLIA_RPC_URL || (!approved && "https://ethereum-sepolia-rpc.publicnode.com");
  requireCondition(url && new URL(url).protocol === "https:", "Задайте SEPOLIA_RPC_URL (HTTPS).");
  provider = new SepoliaProvider(url, undefined, { cacheTimeout: -1, batchMaxCount: 1 });
  await checkChain();
  step = "чтение distribution.json";
  const config = JSON.parse(await readFile(join(directory, "distribution.json"), "utf8"));
  assert.equal(config.chainId, Number(chainId));
  assert.deepEqual(config.initialWeights, weights);
  addresses = [...config.initialFounders, config.recipient].map(getAddress);
  assert.equal(addresses.length, 4);
  assert.equal(new Set(addresses).size, 4);
  if (mode === "check") {
    for (const address of addresses) console.log(address, formatEther(await provider.getBalance(address)), "Sepolia ETH");
  }
}

async function unlock() {
  assert.ok(approved);
  step = "локальная расшифровка";
  const password = await readPassword(false);
  signers = [];
  // Четвёртый участник только получает голоса. Его ключ не нужен.
  for (let i = 0; i < 3; i++) {
    const encrypted = await readFile(join(directory, `account-${i + 1}.keystore.json`), "utf8");
    const wallet = await Wallet.fromEncryptedJson(encrypted, password);
    assert.equal(wallet.address, addresses[i]);
    signers.push(wallet.connect(provider));
  }
}


function decode(error) {
  for (const data of [error.data, error.info?.error?.data, error.error?.data]) {
    const hex = typeof data === "string" ? data : data?.data;
    if (!/^0x[0-9a-f]{8,}$/i.test(hex)) continue;
    try {
      const parsed = abi.parseError(hex);
      if (parsed) return { name: parsed.name, text: parsed.name + "(" + parsed.args.join(", ") + ") " + hex };
    } catch { /* Не печатаем сырой ответ RPC. */ }
  }
  return null;
}

async function latest() {
  for (let i = 0; i < 10; i++) {
    const block = await provider.getBlock("latest");
    if (block && block.number >= lastBlock) return block;
    await sleep(2000);
  }
  requireCondition(false, "RPC отстаёт от подтверждённого блока. Возобновите позже.");
}

function event(receipt, name) {
  for (const log of receipt.logs) {
    if (log.address !== dao.target) continue;
    const parsed = abi.parseLog(log);
    if (parsed?.name === name) return parsed.args;
  }
  throw new Error("event");
}

async function record(name, hash) {
  step = name;
  assert.match(hash, /^0x[0-9a-f]{64}$/i);
  const receipt = await provider.getTransactionReceipt(hash);
  requireCondition(receipt?.status === 1, "Нет успешной квитанции. Проверьте " + explorer + "tx/" + hash);
  const tx = await provider.getTransaction(hash);
  assert.ok(tx && tx.chainId === chainId && tx.value === 0n && addresses.slice(0, 3).includes(tx.from));
  if (name === "deploy") {
    assert.equal(tx.from, addresses[0]);
    assert.equal(tx.to, null);
    if (!local) assert.equal(receipt.contractAddress, target);
    assert.equal(tx.data, (await factory.getDeployTransaction(addresses.slice(0, 3), weights)).data);
    dao = new Contract(receipt.contractAddress, abi, provider);
  } else {
    assert.equal(tx.to, dao.target);
    assert.ok(abi.parseTransaction(tx));
  }
  lastBlock = Math.max(lastBlock, receipt.blockNumber);
  journal.set(name, { receipt, tx });
  const cost = receipt.gasUsed * receipt.gasPrice;
  gas[addresses.indexOf(tx.from)] += receipt.gasUsed;
  fee += cost;
  console.log(name, "block", receipt.blockNumber, "gasLimit", String(tx.gasLimit), "gasUsed",
    String(receipt.gasUsed), "gwei", formatUnits(receipt.gasPrice, 9), "ETH", formatEther(cost));
  if (!local) console.log(explorer + "tx/" + hash);
  return receipt;
}

async function transact(name, index, request) {
  step = name;
  assert.ok(local || (approved && request.to === target));
  assert.ok(!journal.has(name));
  if (!signers) await unlock();
  step = name;
  const signer = signers[index];
  // При задержке RPC повторяем только симуляцию и оценку газа, никогда не отправку.
  let tx;
  for (let attempt = 0; attempt < 4; attempt++) {
    await checkChain();
    const block = await latest();
    try {
      if (request.to) await provider.call({ ...request, from: signer.address, blockTag: block.number });
      tx = await signer.populateTransaction({ ...request, chainId, value: 0n });
      break;
    } catch (error) {
      const reason = decode(error);
      if (attempt === 3 || !["TransferNotFound", "PollNotFound"].includes(reason?.name)) throw error;
      console.log(reason.text, "Повтор чтения RPC");
      await sleep(4000);
    }
  }
  assert.equal(tx.chainId, chainId);
  requireCondition(local || (tx.maxFeePerGas ?? tx.gasPrice) <= feeLimit, "Лимит 5 gwei превышен.");
  const raw = await signer.signTransaction(tx);
  const hash = keccak256(raw);
  if (!local) await writeFile(join(directory, name + ".tx"), hash, { flag: "wx" });
  await provider.broadcastTransaction(raw);
  await provider.waitForTransaction(hash, 1, 180000);
  const receipt = await record(name, hash);
  await latest();
  return receipt;
}

async function send(name, index, method, ...args) {
  step = name;
  const saved = journal.get(name);
  if (saved) {
    const parsed = abi.parseTransaction(saved.tx);
    assert.equal(parsed.name, method);
    assert.equal(saved.tx.from, addresses[index]);
    // Дедлайн берём из исходной транзакции. При перезапуске он не сдвигается.
    if (["createPoll", "proposeTransfer"].includes(method)) args[args.length - 1] = parsed.args.at(-1);
    assert.equal(saved.tx.data, abi.encodeFunctionData(method, args));
    return saved.receipt;
  }
  return transact(name, index, await dao[method].populateTransaction(...args));
}

async function simulate(method, args, index, blockTag, expected) {
  step = "eth_call " + method;
  try {
    await dao[method].staticCall(...args, { from: addresses[index], blockTag });
    console.log(step, "OK", blockTag);
    assert.ok(!expected);
  } catch (error) {
    const reason = decode(error);
    if (!reason || (expected && reason.name !== expected)) throw error;
    console.log(step, blockTag, reason.text);
  }
}

async function waitUntil(end) {
  if ((await latest()).timestamp >= end) return;
  if (local) {
    await provider.send("evm_setNextBlockTimestamp", [end]);
    await provider.send("evm_mine", []);
    return;
  }
  console.log("Ожидание срока до", new Date(end * 1000).toISOString());
  while ((await latest()).timestamp < end) await sleep(12000);
}

const proposalId = (receipt) => event(receipt, "TransferProposed").proposalId;
const pollId = (receipt) => event(receipt, "PollCreated").pollId;
const at = (receipt) => ({ blockTag: receipt.blockNumber });

async function composition(expected, overrides = {}) {
  step = "проверка весов, блок " + (overrides.blockTag ?? "latest");
  const values = [];
  for (const address of addresses) values.push(await dao.votingWeight(address, overrides));
  assert.deepEqual(values, expected.map(BigInt));
  assert.equal(await dao.totalVotes(overrides), values.reduce((x, y) => x + y));
  const count = expected.filter(Boolean).length;
  assert.equal(await dao.founderCount(overrides), BigInt(count));
  for (let i = 0; i < count; i++) assert.ok(expected[addresses.indexOf(await dao.founderAt(i, overrides))]);
  console.log("Веса", values.join("/"));
}

// После записи сверяем все поля с одним блоком. У разных узлов RPC latest может различаться.
async function verifyPartial(receipt, id) {
  step = "проверка частичной передачи, блок " + receipt.blockNumber;
  const closed = event(receipt, "TransferClosed");
  assert.equal(closed.proposalId, id);
  assert.equal(closed.status, 1n);
  const state = await dao.getTransferProposal(id, at(receipt));
  assert.equal(state.status, 1n);
  assert.equal(state.forWeight, 80n);
  assert.equal(state.amount, 10n);
  await composition([40, 30, 10, 20], at(receipt));
}

async function inspect() {
  const block = await latest();
  console.log("Блок", block.number, new Date(block.timestamp * 1000).toISOString());
  const current = [];
  for (const address of addresses) current.push(await dao.votingWeight(address));
  console.log("Текущие веса", current.join("/"));
  for (const [name, { receipt, tx }] of journal) {
    if (!tx.to) continue;
    const method = abi.parseTransaction(tx).name;
    if (!["createPoll", "proposeTransfer"].includes(method)) continue;
    const poll = method === "createPoll";
    const id = poll ? pollId(receipt) : proposalId(receipt);
    const state = poll ? await dao.getPoll(id) : await dao.getTransferProposal(id);
    const end = Number(state.deadline);
    console.log(name, "ID", String(id), "snapshot", String(state.snapshotId),
      poll ? (state.finalized ? "Finalized" : "Open") : ["Open", "Executed", "Expired", "Conflict"][state.status],
      poll ? state.optionWeights.join("/") : [state.forWeight, state.againstWeight].join("/"),
      "deadline", new Date(end * 1000).toISOString(), "осталось секунд", Math.max(0, end - block.timestamp));
    if (name === "expiring" && mode === "diagnose") {
      for (const tag of [receipt.blockNumber - 1, receipt.blockNumber, block.number]) {
        await simulate("voteTransfer", [id, false], 1, tag);
      }
    }
  }
}

async function scenario() {
  const [, b, c, d] = addresses;
  const day = (await latest()).timestamp + 86400;
  const options = ["Понедельник", "Вторник"];
  const original = pollId(await send("poll", 0, "createPoll", options, day));
  const first = proposalId(await send("proposal", 0, "proposeTransfer", d, 10, day));
  const competing = proposalId(await send("competing", 1, "proposeTransfer", d, 5, day));
  const expiring = proposalId(await send("expiring", 0, "proposeTransfer", d, 1, day));
  if (!journal.has("full")) await composition([50, 30, 20, 0]);
  const short = await dao.getTransferProposal(expiring);
  await waitUntil(Number(short.deadline));
  if (short.status === 0n) {
    await simulate("voteTransfer", [expiring, false], 1, (await latest()).number, "TransferDeadlineReached");
    await send("expire", 0, "closeExpiredTransfer", expiring);
  }
  assert.equal((await dao.getTransferProposal(expiring)).status, 2n);

  // Срок старого голосования мог истечь во время перерыва. Не повторяем его создание.
  const old = await dao.getPoll(original);
  const now = (await latest()).timestamp;
  if (!old.finalized && Number(old.deadline) <= now && !journal.has("autoPoll")) {
    await send("closeOriginal", 0, "finalizePoll", original);
  }
  let poll = original;
  for (let attempt = 0; ; attempt++) {
    const key = attempt ? "autoPoll-" + attempt : "autoPoll";
    const state = await dao.getPoll(poll);
    const time = (await latest()).timestamp;
    if (!journal.has(key) && (state.finalized ? state.voterCount === 3n : Number(state.deadline) >= time + 600)) break;
    if (attempt && !state.finalized && Number(state.deadline) <= time) {
      await send("closeAuto-" + poll, 0, "finalizePoll", poll);
    }
    poll = pollId(await send(key, 0, "createPoll", options, time + 86400));
  }
  // Пока все трое в составе, проверяем автоматическую финализацию последним голосом.
  const votes = [[0, 0], [1, 1], [2, 0]];
  for (const [i, option] of votes) {
    if (!await dao.hasPollVoted(poll, addresses[i])) {
      await send("autoVote" + poll + "-" + i, i, "vote", poll, option);
    }
  }
  const winner = await dao.getPoll(poll, { blockTag: (await latest()).number });
  assert.ok(winner.finalized && winner.hasWinner && winner.winnerIndex === 0n && winner.voterCount === 3n);
  assert.deepEqual([...winner.optionWeights], [70n, 30n]);

  // Старые открытые заявки используем для конфликта, просроченные закрываем.
  let conflict;
  for (const id of [first, competing]) {
    const state = await dao.getTransferProposal(id);
    if (state.status === 3n) conflict = id;
    if (state.status !== 0n) continue;
    if (Number(state.deadline) <= (await latest()).timestamp && !journal.has("full")) {
      await send("expired-" + id, 0, "closeExpiredTransfer", id);
    } else if (Number(state.deadline) > (await latest()).timestamp + 600) {
      conflict ??= id;
    }
  }
  if (journal.has("conflictProposal") || conflict === undefined) {
    requireCondition(journal.has("conflictProposal") || !await dao.isFounder(d),
      "Срок конфликтующей заявки истёк после полной передачи. Нужна сверка журнала.");
    conflict = proposalId(await send("conflictProposal", 0, "proposeTransfer", d, 5, day));
  }
  const full = proposalId(await send("full", 2, "proposeTransfer", d, 20, day));
  async function vote(id, index, support) {
    const name = "transfer-" + id + "-" + index;
    if (!journal.has(name)) {
      const current = await dao.getTransferProposal(id);
      requireCondition(current.status === 0n && Number(current.deadline) > (await latest()).timestamp + 30,
        "Предложение " + id + " закрыто или срок близок. Нужна проверка статуса.");
      requireCondition(!await dao.hasTransferVoted(id, addresses[index]), "Голос уже есть вне журнала.");
    }
    return send(name, index, "voteTransfer", id, support);
  }
  await vote(full, 2, false);
  const half = await vote(full, 0, true);
  const pending = await dao.getTransferProposal(full, at(half));
  assert.equal(pending.status, 0n);
  assert.equal(pending.forWeight, 50n);
  assert.equal(pending.againstWeight, 20n);
  await composition([50, 30, 20, 0], at(half));
  await simulate("voteTransfer", [full, false], 0, half.blockNumber, "TransferAlreadyVoted");
  const executed = await vote(full, 1, true);
  const result = await dao.getTransferProposal(full, at(executed));
  assert.equal(result.status, 1n);
  assert.equal(result.forWeight, 80n);
  assert.equal(await dao.isFounder(c, at(executed)), false);
  assert.equal(await dao.isFounder(d, at(executed)), true);
  await composition([50, 30, 0, 20], at(executed));

  // Выбывший адрес сохраняет право голоса в старом снимке.
  await simulate("voteTransfer", [conflict, true], 3, executed.blockNumber, "NotInTransferSnapshot");
  await vote(conflict, 2, true);
  const conflictReceipt = await vote(conflict, 0, true);
  const failed = await dao.getTransferProposal(conflict, at(conflictReceipt));
  assert.equal(failed.status, 3n);
  assert.equal(failed.forWeight, 70n);
  await composition([50, 30, 0, 20], at(conflictReceipt));

  const partial = proposalId(await send("partial", 0, "proposeTransfer", c, 10, day));
  await vote(partial, 0, true);
  const partialReceipt = await vote(partial, 1, true);
  await verifyPartial(partialReceipt, partial);

  // При перерыве до первого голоса пустой опрос может успеть истечь.
  let timedName = "timed";
  for (let attempt = 1; journal.has(timedName); attempt++) {
    const id = pollId(journal.get(timedName).receipt);
    const state = await dao.getPoll(id);
    if (state.voterCount > 0n) break;
    if (!state.finalized && Number(state.deadline) > (await latest()).timestamp + 45) break;
    if (!state.finalized) {
      await waitUntil(Number(state.deadline));
      await send("closeEmpty-" + id, 0, "finalizePoll", id);
    }
    timedName = "timed-" + attempt;
  }
  const timed = pollId(await send(timedName, 0, "createPoll", ["А", "Б"], (await latest()).timestamp + 300));
  if (!await dao.hasPollVoted(timed, b)) await send("timedVote-" + timed, 1, "vote", timed, 1);
  const before = await dao.getPoll(timed);
  await waitUntil(Number(before.deadline));
  const after = before.finalized ? before : await dao.getPoll(timed,
    at(await send("finalizeTimed", 0, "finalizePoll", timed)));
  assert.ok(after.finalized && after.hasWinner && after.winnerIndex === 1n && after.voterCount === 1n);
  assert.deepEqual([...after.optionWeights], [0n, 30n]);
  console.log("OK: 70/30, 50%, 80%, полная и частичная передачи, Conflict, Expired, итог по сроку 0/30.");
}

async function run() {
  await setup();
  if (mode === "check") return;
  if (local) {
    await transact("deploy", 0, await factory.getDeployTransaction(addresses.slice(0, 3), weights));
    const deadline = (await latest()).timestamp + 3600;
    await send("poll", 0, "createPoll", ["Понедельник", "Вторник"], deadline);
    await send("proposal", 0, "proposeTransfer", addresses[3], 10, deadline);
    await send("competing", 1, "proposeTransfer", addresses[3], 5, deadline);
    await send("expiring", 0, "proposeTransfer", addresses[3], 1, (await latest()).timestamp + 180);
    if (mode === "local-expired") await waitUntil(deadline);
  } else {
    const files = (await readdir(directory)).filter(x => x.endsWith(".tx"));
    for (const name of ["deploy", "poll", "proposal", "competing", "expiring"]) {
      requireCondition(files.includes(name + ".tx"), "Нет исходной квитанции " + name + ".tx. Проверьте журнал.");
    }
    for (const file of ["deploy.tx", ...files.filter(x => x !== "deploy.tx")]) {
      await record(file.slice(0, -3), (await readFile(join(directory, file), "utf8")).trim());
    }
    console.log(explorer + "address/" + dao.target);
  }
  await inspect();
  if (!local && journal.has("partial")) {
    const id = proposalId(journal.get("partial").receipt);
    const saved = journal.get("transfer-" + id + "-1");
    if (saved) await verifyPartial(saved.receipt, id);
  }
  if (mode === "report") await saveReport();
  if (local || approved) {
    step = "проверка начального распределения";
    await composition([50, 30, 20, 0], at(journal.get("deploy").receipt));
    await scenario();
    if (local) {
      const count = journal.size;
      await scenario();
      assert.equal(journal.size, count);
      const report = await buildReport({ dao, journal, addresses, block: await latest(), explorer });
      assert.ok(!report.includes("Нет подтверждения в журнале"));
      console.log("Повторный запуск без новых транзакций.");
    } else {
      try {
        await saveReport();
      } catch (error) {
        console.error("Сценарий завершён, отчёт не обновлён.", error.code ?? "Ошибка отчёта",
          "Для обновления запустите только node scripts/daoSepolia.js report");
        process.exitCode = 1;
      }
    }
  } else {
    console.log("Только чтение. Подписанты не загружены.");
    if (["test", "resume"].includes(mode)) console.log("Для записи требуется явный флаг --send-sepolia.");
  }
  console.log("Газ", gas.map(String).join("/"), "Суммарная комиссия", formatEther(fee), "ETH");
}

async function saveReport() {
  step = "формирование таблицы Sepolia";
  const report = await buildReport({ dao, journal, addresses, block: await latest(), explorer });
  await writeFile(new URL("../Sepolia-results.md", import.meta.url), report, "utf8");
  console.log("Таблица сохранена в Sepolia-results.md");
}

try {
  await run();
} catch (error) {
  console.error("Остановка:", step, error.cause === "public" ? error.message :
    decode(error)?.text ?? error.code ?? "Ошибка проверки");
  if (error.code === "ERR_ASSERTION" && [error.expected, error.actual].every(
    value => [value].flat().every(x => ["bigint", "number", "boolean"].includes(typeof x)))) {
    console.error("Ожидалось", String(error.expected), "получено", String(error.actual));
  }
  process.exitCode = 1;
} finally {
  archive?.destroy();
  provider?.destroy();
  await connection?.close();
}
