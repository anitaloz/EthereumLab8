import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

let connection;
let web3;
let alice;
let bob;
let carol;
let dave;
let deadline;

const Open = 0n;
const Executed = 1n;
const Expired = 2n;
const Conflict = 3n;

beforeEach(async () => {
  connection = await network.create();
  web3 = new Web3(connection.provider);
  [alice, bob, carol, dave] = await web3.eth.getAccounts();
  deadline = await latestTime() + 300n;
});

afterEach(async () => {
  await connection?.close();
});

async function send(transaction, from = alice) {
  const gas = await transaction.estimateGas({ from });
  return transaction.send({ from, gas });
}

async function deploy(weights = [7, 3]) {
  const { abi, bytecode } = await artifacts.readArtifact("DAO");
  return send(new web3.eth.Contract(abi).deploy({
    data: bytecode,
    arguments: [[alice, bob], weights],
  }));
}

async function latestTime() {
  return (await web3.eth.getBlock("latest")).timestamp;
}

async function expectRevert(dao, method, signature, from = alice) {
  const selector = web3.eth.abi.encodeFunctionSignature(signature);
  await assert.rejects(
    connection.provider.request({
      method: "eth_call",
      params: [{ from, to: dao.options.address, data: method.encodeABI() }, "latest"],
    }),
    (error) => {
      assert.ok(error.data?.startsWith(selector), String(error));
      return true;
    },
  );
}

async function mineAt(timestamp) {
  await connection.provider.request({
    method: "evm_setNextBlockTimestamp",
    params: [Number(timestamp)],
  });
  await connection.provider.request({ method: "evm_mine", params: [] });
  assert.equal(await latestTime(), timestamp);
}

async function propose(dao, recipient, amount, from = alice) {
  const receipt = await send(dao.methods.proposeTransfer(recipient, amount, deadline), from);
  const event = receipt.events.TransferProposed.returnValues;
  assert.equal(event.sender, from);
  assert.equal(event.recipient, recipient);
  assert.equal(event.amount, BigInt(amount));
  assert.equal(event.deadline, deadline);
  return event.proposalId;
}

async function checkClosed(dao, receipt, id, status) {
  const event = receipt.events.TransferClosed.returnValues;
  assert.equal(event.proposalId, id);
  assert.equal(event.status, status);
  assert.equal((await dao.methods.getTransferProposal(id).call()).status, status);
  await expectRevert(dao, dao.methods.voteTransfer(id, true), "TransferAlreadyClosed(uint256)");
  await expectRevert(dao, dao.methods.closeExpiredTransfer(id), "TransferAlreadyClosed(uint256)");
}

async function checkWeights(dao, expected) {
  const weights = await Promise.all(
    [alice, bob, carol, dave].map((address) => dao.methods.votingWeight(address).call()),
  );
  assert.deepEqual(weights, expected);
  assert.equal(await dao.methods.totalVotes().call(), weights.reduce((sum, weight) => sum + weight));
}

test("разделяет ID предложений и общие для двух модулей снимки", async () => {
  const dao = await deploy();
  await send(dao.methods.createPoll(["А", "Б"], deadline));
  const method = dao.methods.proposeTransfer(carol, 2, deadline);
  assert.equal(await method.call({ from: alice }), 0n);
  const receipt = await send(method);
  const event = receipt.events.TransferProposed.returnValues;
  assert.equal(event.proposalId, 0n);
  assert.equal(event.snapshotId, 1n);
  const p = await dao.methods.getTransferProposal(0).call();
  assert.deepEqual(
    [p.sender, p.recipient, p.amount, p.snapshotId, p.deadline, p.forWeight, p.againstWeight, p.status],
    [alice, carol, 2n, 1n, deadline, 0n, 0n, Open],
  );
  assert.equal(await dao.methods.hasTransferVoted(0, alice).call(), false);
});

test("проверяет владельца, адрес получателя, сумму и будущий дедлайн", async () => {
  const dao = await deploy();
  const now = await latestTime();
  const proposeTransfer = dao.methods.proposeTransfer;
  await expectRevert(dao, proposeTransfer(dave, 1, deadline), "NotFounder(address)", carol);
  await expectRevert(dao, proposeTransfer("0x" + "0".repeat(40), 1, deadline), "InvalidFounderAddress()");
  for (const recipient of [alice, bob]) {
    await expectRevert(dao, proposeTransfer(recipient, 1, deadline), "FounderAlreadyExists(address)");
  }
  await expectRevert(dao, proposeTransfer(carol, 0, deadline), "InvalidVotingWeight()");
  await expectRevert(dao, proposeTransfer(carol, 8, deadline), "InsufficientVotingWeight(address,uint256)");
  for (const time of [now, now - 1n]) {
    await expectRevert(dao, proposeTransfer(carol, 1, time), "InvalidTransferDeadline(uint256)");
  }
});

test("отклоняет неизвестный ID при чтении, голосовании и закрытии", async () => {
  const dao = await deploy();
  await propose(dao, carol, 2);
  for (const method of [
    dao.methods.voteTransfer(1, true), dao.methods.closeExpiredTransfer(1),
    dao.methods.getTransferProposal(1), dao.methods.hasTransferVoted(1, alice),
  ]) {
    await expectRevert(dao, method, "TransferNotFound(uint256)");
  }
});

test("ровно 50% после всех голосов оставляют предложение открытым, изменить голос нельзя", async () => {
  const dao = await deploy([5, 5]);
  const id = await propose(dao, carol, 2);
  await send(dao.methods.voteTransfer(id, true));
  assert.equal(await dao.methods.hasTransferVoted(id, alice).call(), true);
  await expectRevert(dao, dao.methods.voteTransfer(id, false), "TransferAlreadyVoted(uint256,address)");
  const receipt = await send(dao.methods.voteTransfer(id, false), bob);
  const event = receipt.events.TransferVoted.returnValues;
  assert.deepEqual([event.proposalId, event.voter, event.support, event.weight], [id, bob, false, 5n]);
  assert.equal(receipt.events.TransferClosed, undefined);
  const p = await dao.methods.getTransferProposal(id).call();
  assert.deepEqual([p.forWeight, p.againstWeight, p.status], [5n, 5n, Open]);
  await checkWeights(dao, [5n, 5n, 0n, 0n]);
});

test("суммирует голоса и выполняет частичную передачу в транзакции решающего голоса", async () => {
  const dao = await deploy([5, 5]);
  const id = await propose(dao, carol, 2);
  await send(dao.methods.voteTransfer(id, true), bob);
  await checkWeights(dao, [5n, 5n, 0n, 0n]);
  const receipt = await send(dao.methods.voteTransfer(id, true));
  await checkClosed(dao, receipt, id, Executed);
  assert.equal((await dao.methods.getTransferProposal(id).call()).forWeight, 10n);
  assert.equal(await dao.methods.founderCount().call(), 3n);
  await checkWeights(dao, [3n, 5n, 2n, 0n]);
});

test("разрешает исполнение за секунду до дедлайна и только закрытие с момента дедлайна", async () => {
  const dao = await deploy([5, 4]);
  const first = await propose(dao, carol, 1);
  const second = await propose(dao, dave, 1);
  const close = dao.methods.closeExpiredTransfer(second);
  await expectRevert(dao, close, "TransferDeadlinePending(uint256)", dave);
  const vote = dao.methods.voteTransfer(first, true);
  const gas = await vote.estimateGas({ from: alice });
  await connection.provider.request({
    method: "evm_setNextBlockTimestamp", params: [Number(deadline - 1n)],
  });
  const receipt = await vote.send({ from: alice, gas });
  assert.equal(await latestTime(), deadline - 1n);
  await checkClosed(dao, receipt, first, Executed);
  await mineAt(deadline);
  await expectRevert(dao, dao.methods.voteTransfer(second, true), "TransferDeadlineReached(uint256)");
  // Проверяем доступность закрытия в самом граничном блоке без добычи следующего.
  await close.call({ from: dave });
  await checkClosed(dao, await send(close, dave), second, Expired);
  await checkWeights(dao, [4n, 4n, 1n, 0n]);
});

test("после полной передачи старый снимок сохраняет права выбывшего, новый учитывает получателя", async () => {
  const dao = await deploy();
  const old = await propose(dao, dave, 1, bob);
  const full = await propose(dao, carol, 7);
  assert.deepEqual([old, full], [0n, 1n]);
  await checkClosed(dao, await send(dao.methods.voteTransfer(full, true)), full, Executed);
  assert.equal(await dao.methods.isFounder(alice).call(), false);
  assert.equal(await dao.methods.isFounder(carol).call(), true);
  assert.equal(await dao.methods.founderCount().call(), 2n);
  await checkWeights(dao, [0n, 3n, 7n, 0n]);
  const fresh = await propose(dao, dave, 2, carol);
  await expectRevert(dao, dao.methods.voteTransfer(old, true), "NotInTransferSnapshot(uint256,address)", carol);
  await expectRevert(dao, dao.methods.voteTransfer(fresh, true), "NotInTransferSnapshot(uint256,address)");
  const receipt = await send(dao.methods.voteTransfer(old, true));
  assert.equal(receipt.events.TransferVoted.returnValues.weight, 7n);
  await checkClosed(dao, receipt, old, Executed);
  await send(dao.methods.voteTransfer(fresh, false), carol);
  assert.equal((await dao.methods.getTransferProposal(fresh).call()).againstWeight, 7n);
  await checkWeights(dao, [0n, 2n, 7n, 1n]);
});

test("закрывает конфликт при нехватке остатка и при занятом адресе получателя", async () => {
  const dao = await deploy();
  const first = await propose(dao, carol, 4);
  const insufficient = await propose(dao, dave, 4);
  const occupied = await propose(dao, carol, 1, bob);
  await send(dao.methods.voteTransfer(first, true));
  for (const id of [insufficient, occupied]) {
    const receipt = await send(dao.methods.voteTransfer(id, true));
    await checkClosed(dao, receipt, id, Conflict);
    assert.equal((await dao.methods.getTransferProposal(id).call()).forWeight, 7n);
    await checkWeights(dao, [3n, 3n, 4n, 0n]);
  }
});
