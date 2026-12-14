export const target = "0x79D184a3EFcEf29882ceBe8C0f469A79e9e66699";
export const sepolia = 11155111n;
const chainId = "0x" + sepolia.toString(16);
const maxFee = 5_000_000_000n;
// Web3 подписывается на события провайдера. Смена адреса не требует новых подписок.
const clients = new WeakMap();

async function priorityFee(request, base) {
  let tip;
  try {
    tip = BigInt(await request("eth_maxPriorityFeePerGas"));
  } catch (error) {
    const unsupported = [-32601, -32004, 4200].includes(error.code)
      || /eth_maxPriorityFeePerGas.*(?:does not exist|not available|not supported|not found)/i.test(error.message);
    if (!unsupported) throw error;
    // eth_gasPrice уже включает базовую плату. Оценки могут относиться к разным блокам.
    const price = BigInt(await request("eth_gasPrice"));
    tip = price - base;
  }
  // Узел Infura в Sepolia отклоняет нулевую надбавку. Минимум — 1 wei за единицу газа.
  return tip > 0n ? tip : 1n;
}

export async function connect(provider, Web3, abi, { account, permissions = false, interactive = true } = {}) {
  if (!provider) throw Error("Откройте страницу в браузере с расширением MetaMask.");
  const request = (method, params = []) => provider.request({ method, params });
  if (permissions) {
    await request("wallet_requestPermissions", [{ eth_accounts: {} }]);
  } else if (interactive) {
    await request("eth_requestAccounts");
  }
  if (BigInt(await request("eth_chainId")) !== sepolia) {
    if (!interactive) throw Error("Выберите Ethereum Sepolia.");
    await request("wallet_switchEthereumChain", [{ chainId }]);
  }

  const accounts = await request("eth_accounts");
  if (!accounts.length) throw Error("Подключите аккаунт MetaMask.");
  const same = (a, b) => a?.toLowerCase() === b.toLowerCase();
  const from = account ? accounts.find(address => same(address, account)) : accounts[0];
  if (!from) throw Error("Разрешите сайту доступ к этому аккаунту в MetaMask.");
  let valid = true;

  async function check() {
    if (BigInt(await request("eth_chainId")) !== sepolia) throw Error("Выберите Ethereum Sepolia.");
    const current = await request("eth_accounts");
    // Пользователь может выбрать второй разрешённый адрес. Смена порядка в кошельке
    // во время подготовки операции требует заново проверить выбор пользователя.
    if (!valid || !same(current[0], accounts[0]) || !current.some(address => same(address, from))) {
      throw Error("Аккаунт изменился. Проверьте адрес и повторите действие.");
    }
  }

  await check();
  if (await request("eth_getCode", [target, "latest"]) === "0x") throw Error("В Sepolia не найден код DAO.");
  if (!clients.has(provider)) {
    const web3 = new Web3(provider);
    clients.set(provider, { web3, dao: new web3.eth.Contract(abi, target) });
  }
  const { web3, dao } = clients.get(provider);

  async function send(method, onHash) {
    await check();
    const tx = { from, to: target, data: method.encodeABI(), value: "0x0" };
    // Сначала проверяем правила DAO без подписи и оплаты газа.
    await request("eth_call", [tx, "latest"]);
    const block = await request("eth_getBlockByNumber", ["latest", false]);
    const base = BigInt(block.baseFeePerGas);
    const tip = await priorityFee(request, base);
    if (base + tip > maxFee) throw Error("Цена газа выше 5 gwei. Попробуйте позже.");
    const fee = 2n * base + tip;
    await check();
    const hash = await request("eth_sendTransaction", [{
      ...tx, chainId,
      maxPriorityFeePerGas: web3.utils.toHex(tip),
      maxFeePerGas: web3.utils.toHex(fee > maxFee ? maxFee : fee),
    }]);
    if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw Error("Проверьте историю операций MetaMask.");
    onHash(hash);
    // После отправки повторяем только чтение квитанции.
    for (let i = 0; i < 60; i++) {
      if (BigInt(await request("eth_chainId")) !== sepolia) throw Error("Сеть изменилась. Проверьте транзакцию в Etherscan.");
      const receipt = await request("eth_getTransactionReceipt", [hash]);
      if (receipt) {
        if (BigInt(receipt.status) !== 1n) throw Error("Транзакция завершилась ошибкой.");
        for (const log of receipt.logs) {
          if (log.address.toLowerCase() !== target.toLowerCase()) continue;
          for (const name of ["PollCreated", "TransferProposed"]) {
            const event = abi.find(e => e.type === "event" && e.name === name);
            if (web3.eth.abi.encodeEventSignature(event) === log.topics[0]) {
              return BigInt(log.topics[1]);
            }
          }
        }
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    throw Error("Ожидание истекло. Проверьте статус в Etherscan перед повтором.");
  }

  return { from, accounts, dao: dao.methods, send, check, web3, invalidate() { valid = false; } };
}
