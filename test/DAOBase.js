import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";

let connection;
let web3;
let accounts;
let artifact;

before(async () => {
  connection = await network.create();
  web3 = new Web3(connection.provider);
  accounts = await web3.eth.getAccounts();
  artifact = await artifacts.readArtifact("DAOBaseHarness");
});

after(async () => {
  await connection?.close();
});

async function send(transaction) {
  const from = accounts[0];
  const gas = await transaction.estimateGas({ from });
  return transaction.send({ from, gas });
}

async function deployHarness() {
  const [, alice, bob] = accounts;
  return send(new web3.eth.Contract(artifact.abi).deploy({
    data: artifact.bytecode,
    arguments: [[alice, bob], [7, 3]],
  }));
}

async function takeSnapshot(dao) {
  const receipt = await send(dao.methods.createSnapshot());
  return receipt.events.SnapshotCreated.returnValues.snapshotId;
}

test("снимок сохраняет веса и число учредителей", async () => {
  const [, alice, bob, carol] = accounts;
  const dao = await deployHarness();
  const id = await takeSnapshot(dao);

  assert.equal(id, 0n);
  assert.equal(await dao.methods.snapshotFounderCount(id).call(), 2n);
  assert.equal(await dao.methods.snapshotWeight(id, alice).call(), 7n);
  assert.equal(await dao.methods.snapshotWeight(id, bob).call(), 3n);
  assert.equal(await dao.methods.snapshotWeight(id, carol).call(), 0n);
});

test("частичная передача сохраняет отправителя и общий вес", async () => {
  const [, alice, bob, carol] = accounts;
  const dao = await deployHarness();

  await send(dao.methods.transferVotes(alice, carol, 2));
  assert.equal(await dao.methods.founderCount().call(), 3n);
  assert.equal(await dao.methods.isFounder(alice).call(), true);
  assert.equal(await dao.methods.isFounder(carol).call(), true);
  assert.equal(await dao.methods.votingWeight(alice).call(), 5n);
  assert.equal(await dao.methods.votingWeight(bob).call(), 3n);
  assert.equal(await dao.methods.votingWeight(carol).call(), 2n);
  assert.equal(await dao.methods.totalVotes().call(), 10n);
});

test("полная передача удаляет отправителя и допускает следующую полную передачу", async () => {
  const [, alice, bob, carol, dave] = accounts;
  const dao = await deployHarness();

  await send(dao.methods.transferVotes(alice, carol, 7));
  assert.equal(await dao.methods.isFounder(alice).call(), false);
  assert.equal(await dao.methods.votingWeight(alice).call(), 0n);
  assert.equal(await dao.methods.founderCount().call(), 2n);
  assert.equal(await dao.methods.founderAt(0).call(), carol);
  assert.equal(await dao.methods.founderAt(1).call(), bob);
  assert.equal(await dao.methods.votingWeight(carol).call(), 7n);

  // Повторная передача проверяет, что индекс перемещённого учредителя обновился.
  await send(dao.methods.transferVotes(carol, dave, 7));
  assert.equal(await dao.methods.isFounder(carol).call(), false);
  assert.equal(await dao.methods.founderAt(0).call(), dave);
  assert.equal(await dao.methods.votingWeight(dave).call(), 7n);
  assert.equal(await dao.methods.votingWeight(bob).call(), 3n);
  assert.equal(await dao.methods.totalVotes().call(), 10n);
});

test("частичная и полная передачи сохраняют старые снимки", async () => {
  const [, alice, bob, carol, dave] = accounts;
  const dao = await deployHarness();
  const first = await takeSnapshot(dao);
  await send(dao.methods.transferVotes(alice, carol, 2));
  const second = await takeSnapshot(dao);
  await send(dao.methods.transferVotes(alice, dave, 5));
  const third = await takeSnapshot(dao);

  assert.deepEqual([first, second, third], [0n, 1n, 2n]);
  for (const [id, count, weights] of [
    [first, 2n, [7n, 3n, 0n, 0n]],
    [second, 3n, [5n, 3n, 2n, 0n]],
    [third, 3n, [0n, 3n, 2n, 5n]],
  ]) {
    assert.equal(await dao.methods.snapshotFounderCount(id).call(), count);
    const snapshotWeights = await Promise.all(
      [alice, bob, carol, dave].map((account) => dao.methods.snapshotWeight(id, account).call()),
    );
    assert.deepEqual(snapshotWeights, weights);
  }
});
