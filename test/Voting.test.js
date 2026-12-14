import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

let connection;
let web3;
let alice;
let bob;
let outsider;

beforeEach(async () => {
  connection = await network.create();
  web3 = new Web3(connection.provider);
  [alice, bob, outsider] = await web3.eth.getAccounts();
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

async function createPoll(dao, options = ["Первый", "Второй"]) {
  const deadline = await latestTime() + 300n;
  const receipt = await send(dao.methods.createPoll(options, deadline));
  const event = receipt.events.PollCreated.returnValues;
  assert.equal(event.creator, alice);
  assert.equal(event.deadline, deadline);
  return { id: event.pollId, deadline, snapshotId: event.snapshotId };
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

test("создаёт независимые голосования с 2 и 10 вариантами", async () => {
  const dao = await deploy();
  const first = await createPoll(dao);
  const options = Array.from({ length: 10 }, (_, index) => String(index));
  const second = await createPoll(dao, options);
  assert.deepEqual([first.id, second.id], [0n, 1n]);
  assert.deepEqual([first.snapshotId, second.snapshotId], [0n, 1n]);
  const poll = await dao.methods.getPoll(second.id).call();
  assert.equal(poll.snapshotId, second.snapshotId);
  assert.equal(poll.deadline, second.deadline);
  assert.equal(poll.voterCount, 0n);
  assert.deepEqual(poll.options, options);
  assert.deepEqual(poll.optionWeights, Array(10).fill(0n));
  assert.equal(poll.finalized, false);
  assert.equal(poll.hasWinner, false);
  assert.equal(poll.winnerIndex, 0n);
});

test("отклоняет чужое создание, 1 и 11 вариантов и дедлайн в настоящем или прошлом", async () => {
  const dao = await deploy();
  const now = await latestTime();
  const valid = ["А", "Б"];
  await expectRevert(dao, dao.methods.createPoll(valid, now + 300n), "NotFounder(address)", outsider);
  for (const count of [1, 11]) {
    await expectRevert(
      dao, dao.methods.createPoll(Array(count).fill("А"), now + 300n), "InvalidPollOptionCount(uint256)",
    );
  }
  for (const deadline of [now, now - 1n]) {
    await expectRevert(dao, dao.methods.createPoll(valid, deadline), "InvalidPollDeadline(uint256)");
  }
});

test("все операции над голосованием отклоняют несуществующий ID", async () => {
  const dao = await deploy();
  await createPoll(dao);
  for (const method of [
    dao.methods.vote(1, 0), dao.methods.finalizePoll(1),
    dao.methods.getPoll(1), dao.methods.hasPollVoted(1, alice),
  ]) {
    await expectRevert(dao, method, "PollNotFound(uint256)");
  }
});

test("подсчитывает веса, записывает последний голос и завершает голосование", async () => {
  const dao = await deploy();
  const { id } = await createPoll(dao);
  assert.equal(await dao.methods.hasPollVoted(id, alice).call(), false);
  await send(dao.methods.vote(id, 1));
  assert.equal(await dao.methods.hasPollVoted(id, alice).call(), true);
  assert.equal((await dao.methods.getPoll(id).call()).finalized, false);

  const receipt = await send(dao.methods.vote(id, 0), bob);
  const event = receipt.events.PollVoted.returnValues;
  assert.equal(event.pollId, id);
  assert.equal(event.voter, bob);
  assert.equal(event.optionIndex, 0n);
  assert.equal(event.weight, 3n);
  assert.equal(receipt.events.PollFinalized.returnValues.winnerIndex, 1n);
  const poll = await dao.methods.getPoll(id).call();
  assert.deepEqual(poll.optionWeights, [3n, 7n]);
  assert.equal(poll.voterCount, 2n);
  assert.equal(poll.finalized, true);
  assert.equal(poll.hasWinner, true);
  assert.equal(poll.winnerIndex, 1n);
  await expectRevert(dao, dao.methods.vote(id, 1), "PollAlreadyFinalized(uint256)");
  await expectRevert(dao, dao.methods.finalizePoll(id), "PollAlreadyFinalized(uint256)", outsider);
});

test("отклоняет постороннего, неверный индекс, повторный голос и раннюю финализацию", async () => {
  const dao = await deploy();
  const { id } = await createPoll(dao);
  await expectRevert(dao, dao.methods.vote(id, 0), "NotInPollSnapshot(uint256,address)", outsider);
  await expectRevert(dao, dao.methods.vote(id, 2), "InvalidPollOptionIndex(uint256)");
  await expectRevert(dao, dao.methods.finalizePoll(id), "PollDeadlinePending(uint256)", outsider);
  await send(dao.methods.vote(id, 0));
  await expectRevert(dao, dao.methods.vote(id, 1), "PollAlreadyVoted(uint256,address)");
  assert.deepEqual((await dao.methods.getPoll(id).call()).optionWeights, [7n, 0n]);
});

test("принимает голос за секунду до дедлайна и прекращает приём точно в дедлайн", async () => {
  const dao = await deploy();
  const { id, deadline } = await createPoll(dao);
  const vote = dao.methods.vote(id, 0);
  const gas = await vote.estimateGas({ from: alice });
  await connection.provider.request({
    method: "evm_setNextBlockTimestamp", params: [Number(deadline - 1n)],
  });
  await vote.send({ from: alice, gas });
  assert.equal(await latestTime(), deadline - 1n);

  await mineAt(deadline);
  await expectRevert(dao, dao.methods.vote(id, 1), "PollDeadlineReached(uint256)", bob);
  // eth_call проверяет доступность финализации в блоке с точным временем дедлайна.
  await dao.methods.finalizePoll(id).call({ from: outsider });
  const receipt = await send(dao.methods.finalizePoll(id), outsider);
  assert.equal(receipt.events.PollFinalized.returnValues.hasWinner, true);
  assert.deepEqual((await dao.methods.getPoll(id).call()).optionWeights, [7n, 0n]);
});

test("фиксирует отсутствие победителя при ничьей или отсутствии голосов", async () => {
  const dao = await deploy([5, 5]);
  const tie = await createPoll(dao);
  await send(dao.methods.vote(tie.id, 0));
  await send(dao.methods.vote(tie.id, 1), bob);
  const empty = await createPoll(dao);
  await mineAt(empty.deadline);
  await send(dao.methods.finalizePoll(empty.id), outsider);

  for (const [id, weights] of [[tie.id, [5n, 5n]], [empty.id, [0n, 0n]]]) {
    const poll = await dao.methods.getPoll(id).call();
    assert.deepEqual(poll.optionWeights, weights);
    assert.equal(poll.finalized, true);
    assert.equal(poll.hasWinner, false);
    assert.equal(poll.winnerIndex, 0n);
  }
});

test("после полной передачи прежний учредитель голосует в старом снимке со старым весом", async () => {
  const dao = await deploy();
  const { id, deadline } = await createPoll(dao);
  const proposal = await send(dao.methods.proposeTransfer(outsider, 7, deadline));
  const { proposalId } = proposal.events.TransferProposed.returnValues;
  // У Алисы 7 из 10 голосов, поэтому её голос сразу одобряет передачу.
  await send(dao.methods.voteTransfer(proposalId, true));
  assert.equal(await dao.methods.votingWeight(alice).call(), 0n);
  assert.equal(await dao.methods.votingWeight(outsider).call(), 7n);
  await expectRevert(dao, dao.methods.createPoll(["А", "Б"], deadline), "NotFounder(address)");
  await expectRevert(dao, dao.methods.vote(id, 0), "NotInPollSnapshot(uint256,address)", outsider);
  await send(dao.methods.vote(id, 1));
  await send(dao.methods.vote(id, 0), bob);
  assert.deepEqual((await dao.methods.getPoll(id).call()).optionWeights, [3n, 7n]);

  const receipt = await send(dao.methods.createPoll(["А", "Б"], deadline), outsider);
  const newId = receipt.events.PollCreated.returnValues.pollId;
  await expectRevert(dao, dao.methods.vote(newId, 0), "NotInPollSnapshot(uint256,address)");
  await send(dao.methods.vote(newId, 0), outsider);
  assert.deepEqual((await dao.methods.getPoll(newId).call()).optionWeights, [7n, 0n]);
});
