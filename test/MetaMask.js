import assert from "node:assert/strict";
import { test } from "node:test";
import { artifacts, network } from "hardhat";
import { Web3 } from "web3";
import { connect, target } from "../frontend/wallet.js";
import { serve } from "../scripts/metamaskServer.js";

test("смена аккаунта, разрешение второго адреса и проверка отправителя перед подписью", async () => {
  const { abi } = await artifacts.readArtifact("DAO");
  const alice = "0x" + "1".repeat(40);
  const bob = "0x" + "2".repeat(40);
  let allowed = [alice], prompts = 0, changeDuringCall = false;
  const senders = [];
  const provider = {
    async request({ method, params }) {
      switch (method) {
        case "eth_requestAccounts": prompts++; return [alice];
        case "wallet_requestPermissions":
          assert.deepEqual(params, [{ eth_accounts: {} }]);
          allowed = [alice, bob];
          return [];
        case "eth_accounts": return [...allowed];
        case "eth_chainId": return "0xaa36a7";
        case "eth_getCode": return "0x1234";
        case "eth_call":
          if (changeDuringCall) allowed = [bob, alice];
          return "0x";
        case "eth_getBlockByNumber": return { baseFeePerGas: "0x1" };
        case "eth_maxPriorityFeePerGas": return "0x0";
        case "eth_sendTransaction":
          assert.equal(BigInt(params[0].maxPriorityFeePerGas), 1n);
          assert.equal(BigInt(params[0].maxFeePerGas), 3n);
          senders.push(params[0].from);
          return "0x" + "f".repeat(64);
        case "eth_getTransactionReceipt": return { status: "0x1", logs: [] };
        default: assert.fail(method);
      }
    },
  };
  const select = account => connect(provider, Web3, abi, { account, interactive: false });
  await assert.rejects(select(bob), /доступ/);
  const granted = await connect(provider, Web3, abi, { permissions: true });
  assert.deepEqual(granted.accounts, [alice, bob]);
  const second = await select(bob);
  assert.equal(second.web3, granted.web3);
  assert.equal(second.dao, granted.dao);
  await second.send(second.dao.voteTransfer(0, true), () => {});
  changeDuringCall = true;
  await assert.rejects(granted.send(granted.dao.voteTransfer(0, true), () => {}), /Аккаунт/);
  assert.deepEqual(senders, [bob]);
  assert.equal((await select()).from, bob);
  assert.equal(prompts, 0);
  const refresh = await connect(provider, Web3, abi);
  assert.equal(refresh.from, bob);
  refresh.invalidate();
  await assert.rejects(refresh.check(), /Аккаунт/);
  allowed = [];
  await assert.rejects(select(), /Подключите/);
});

test("страница MetaMask выдаёт ABI и статические файлы без доступа к репозиторию", async t => {
  const { abi } = await artifacts.readArtifact("DAO");
  const server = await serve(abi, 0);
  t.after(() => server.close());
  const get = path => fetch("http://127.0.0.1:" + server.address().port + path);
  for (const path of ["/", "/web3.js", "/app.js", "/wallet.js", "/style.css"]) {
    assert.equal((await get(path)).status, 200);
  }
  assert.deepEqual(await (await get("/abi.json")).json(), abi);
  for (const path of ["/.env", "/package.json", "/.git/config", "/distribution.json"]) {
    assert.equal((await get(path)).status, 404);
  }
});

test("кошелёк запрашивает Sepolia, проверяет отправителя и подписывает только через eth_sendTransaction", async t => {
  const connection = await network.create();
  t.after(() => connection.close());
  const local = connection.provider;
  const web3 = new Web3(local);
  const [alice, bob] = await web3.eth.getAccounts();
  const { abi, bytecode } = await artifacts.readArtifact("DAO");
  const deployment = new web3.eth.Contract(abi).deploy({ data: bytecode, arguments: [[alice], [100]] });
  const contract = await deployment.send({ from: alice, gas: await deployment.estimateGas({ from: alice }) });
  let active = alice, chain = "0x1", requests = 0, reject = false;
  let feeError, price, priceRequests = 0;
  // Подставляем адрес локального DAO только в тестовом провайдере. Внешних запросов нет.
  const mock = {
    async request({ method, params = [] }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [active];
      if (method === "eth_chainId") return chain;
      if (feeError && method === "eth_maxPriorityFeePerGas") throw feeError;
      if (feeError && method === "eth_getBlockByNumber") return { baseFeePerGas: "0x3b9aca00" };
      if (method === "eth_gasPrice") {
        priceRequests++;
        return price;
      }
      if (method === "wallet_switchEthereumChain") {
        assert.equal(params[0].chainId, "0xaa36a7");
        chain = params[0].chainId;
        return null;
      }
      if (method === "eth_sendTransaction") {
        ++requests;
        assert.equal(params[0].to, target);
        assert.equal(params[0].from, alice);
        assert.equal(params[0].chainId, chain);
        assert.equal(params[0].value, "0x0");
        assert.ok(BigInt(params[0].maxFeePerGas) <= 5_000_000_000n);
        if (feeError) {
          const expectedTip = price === "0x77359400" ? 1_000_000_000n : 1n;
          assert.equal(BigInt(params[0].maxPriorityFeePerGas), expectedTip);
          assert.equal(BigInt(params[0].maxFeePerGas), 2_000_000_000n + expectedTip);
        }
        if (reject) throw Object.assign(Error("Отказ"), { code: 4001 });
        params = [{ ...params[0], chainId: "0x7a69", gas: "0x200000" }];
      }
      if (method === "eth_getCode") params = [contract.options.address, "latest"];
      if (["eth_sendTransaction", "eth_call"].includes(method)) {
        params = [{ ...params[0], to: contract.options.address }, ...params.slice(1)];
      }
      const result = await local.request({ method, params });
      if (method === "eth_getTransactionReceipt") {
        for (const log of result.logs) log.address = target;
      }
      return result;
    },
  };
  const { dao, send } = await connect(mock, Web3, abi);
  const deadline = (await web3.eth.getBlock()).timestamp + 600n;
  const create = dao.createPoll(["А", "Б"], deadline);
  const hashes = [];
  const save = hash => hashes.push(hash);

  active = bob;
  await assert.rejects(send(create, save), /Аккаунт/);
  active = alice;
  chain = "0x1";
  await assert.rejects(send(create, save), /Sepolia/);
  chain = "0xaa36a7";
  await assert.rejects(send(dao.vote(0, 0), save));
  assert.equal(requests, 0);
  reject = true;
  await assert.rejects(send(create, save), { code: 4001 });
  assert.equal(requests, 1);
  assert.equal(hashes.length, 0);
  reject = false;
  assert.equal(await send(create, save), 0n);
  await send(dao.vote(0, 1), save);
  assert.equal((await dao.getPoll(0).call()).winnerIndex, 1n);
  feeError = Error('The method "eth_maxPriorityFeePerGas" does not exist / is not available.');
  price = "0x165a0bc00"; // 6 gwei, выше лимита
  await assert.rejects(send(dao.proposeTransfer(bob, 10, deadline), save), /5 gwei/);
  assert.equal(requests, 3);
  price = "0x77359400"; // 2 gwei, из них 1 gwei базовой платы
  assert.equal(await send(dao.proposeTransfer(bob, 10, deadline), save), 0n);
  feeError = Object.assign(Error("Method not found"), { code: -32601 });
  price = "0x3b9aca00"; // eth_gasPrice равен базовой плате, Infura требует минимум 1 wei
  await send(dao.voteTransfer(0, true), save);
  assert.equal(priceRequests, 3);
  assert.equal(await dao.votingWeight(bob).call(), 10n);
  assert.equal(hashes.length, 4);
  assert.equal(requests, 5);
});
