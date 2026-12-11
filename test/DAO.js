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
  artifact = await artifacts.readArtifact("DAO");
});

after(async () => {
  await connection?.close();
});

function deployment(founders, weights) {
  return new web3.eth.Contract(artifact.abi).deploy({
    data: artifact.bytecode,
    arguments: [founders, weights],
  });
}

test("распределяет веса и сохраняет состав учредителей при деплое", async () => {
  const [deployer, alice, bob] = accounts;
  const transaction = deployment([alice, bob], [7, 3]);
  const gas = await transaction.estimateGas({ from: deployer });
  const dao = await transaction.send({ from: deployer, gas });

  assert.equal(await dao.methods.totalVotes().call(), 10n);
  assert.equal(await dao.methods.founderCount().call(), 2n);
  assert.equal(await dao.methods.founderAt(0).call(), alice);
  assert.equal(await dao.methods.founderAt(1).call(), bob);
  assert.equal(await dao.methods.votingWeight(alice).call(), 7n);
  assert.equal(await dao.methods.votingWeight(bob).call(), 3n);
  assert.equal(await dao.methods.isFounder(alice).call(), true);
  assert.equal(await dao.methods.votingWeight(deployer).call(), 0n);
  assert.equal(await dao.methods.isFounder(deployer).call(), false);
});

function rejectsDistribution(title, distribution, signature) {
  test(title, async () => {
    const data = deployment(...distribution(accounts)).encodeABI();
    const selector = web3.eth.abi.encodeFunctionSignature(signature);

    // eth_call выполняет код конструктора без отправки транзакции.
    await assert.rejects(
      connection.provider.request({
        method: "eth_call",
        params: [{ from: accounts[0], data }, "latest"],
      }),
      (error) => {
        assert.ok(error.data?.startsWith(selector), String(error));
        return true;
      },
    );
  });
}

rejectsDistribution("отклоняет пустой состав", () => [[], []], "InvalidInitialDistribution()");
rejectsDistribution(
  "отклоняет массивы разной длины",
  ([alice, bob]) => [[alice, bob], [1]],
  "InvalidInitialDistribution()",
);
rejectsDistribution(
  "отклоняет нулевой адрес",
  () => [["0x0000000000000000000000000000000000000000"], [1]],
  "InvalidFounderAddress()",
);
rejectsDistribution(
  "отклоняет нулевой вес",
  ([alice]) => [[alice], [0]],
  "InvalidVotingWeight()",
);
rejectsDistribution(
  "отклоняет повторяющийся адрес",
  ([alice]) => [[alice, alice], [1, 2]],
  "FounderAlreadyExists(address)",
);
rejectsDistribution(
  "отклоняет переполнение общего веса",
  ([alice, bob]) => [[alice, bob], [(1n << 256n) - 1n, 1n]],
  "Panic(uint256)",
);
