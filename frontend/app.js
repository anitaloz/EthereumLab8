import { connect, target } from "./wallet.js";

const el = id => document.getElementById(id);
const explorer = "https://sepolia.etherscan.io/";
el("contract").href = explorer + "address/" + target;
el("contract").textContent = "Контракт " + target;
const abi = await (await fetch("/abi.json")).json();
const Web3 = window.Web3.Web3 ?? window.Web3;
let metamask, session, busy = false;

window.addEventListener("eip6963:announceProvider", ({ detail }) => {
  if (detail.info.rdns === "io.metamask") metamask = detail.provider;
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

function status(text, error = false) {
  el("status").textContent = text;
  el("status").classList.toggle("error", error);
}

function reset() {
  if (!session) return;
  for (const event of ["accountsChanged", "chainChanged", "disconnect"]) {
    session.provider.removeListener(event, reset);
  }
  session = null;
  el("account").textContent = "Подключитесь снова после смены аккаунта или сети.";
  for (const id of ["founders", "pollInfo", "transferInfo"]) el(id).replaceChildren();
  el("controls").disabled = true;
  el("connect").textContent = "Подключить MetaMask";
  status("");
}

async function run(action) {
  if (busy) return;
  busy = true;
  el("connect").disabled = el("controls").disabled = true;
  status("Запрос к MetaMask…");
  try {
    await action();
  } catch (error) {
    const message = error.code === 4001 ? "Запрос отклонён в MetaMask."
      : error.code === -32002 ? "Завершите предыдущий запрос в кошельке."
      : error.message || "Не удалось выполнить запрос.";
    status(message, true);
  } finally {
    busy = false;
    el("connect").disabled = false;
    el("controls").disabled = !session;
  }
}

async function summary(s) {
  const { dao, from } = s;
  const [total, weight, count] = await Promise.all([
    dao.totalVotes().call(), dao.votingWeight(from).call(), dao.founderCount().call(),
  ]);
  const rows = [];
  for (let i = 0n; i < count; i++) {
    const address = await dao.founderAt(i).call();
    const row = document.createElement("div");
    row.textContent = address + " · " + await dao.votingWeight(address).call();
    rows.push(row);
  }
  if (session !== s) return;
  el("account").textContent = from + " · Ваш вес " + weight + " из " + total
    + (weight === 0n ? " · Вы не входите в текущий состав" : "");
  el("founders").replaceChildren(...rows);
  el("newPoll").querySelector("button").disabled = weight === 0n;
  el("newTransfer").querySelector("button").disabled = weight === 0n;
}

el("connect").onclick = () => run(async () => {
  reset();
  const provider = metamask ?? (window.ethereum?.isMetaMask ? window.ethereum : null);
  const s = await connect(provider, Web3, abi);
  session = { ...s, provider };
  for (const event of ["accountsChanged", "chainChanged", "disconnect"]) provider.on(event, reset);
  await summary(session);
  if (!session) return;
  el("connect").textContent = "Обновить подключение";
  status("Подключено к Sepolia.");
});

async function submit(s, kind, method, id) {
  if (s !== session) return;
  el("tx").replaceChildren();
  status("Проверьте операцию и комиссию в MetaMask.");
  const created = await s.send(method, hash => {
    el("tx").href = explorer + "tx/" + hash;
    el("tx").textContent = "Последняя транзакция · " + hash;
    status("Отправлено. Ждём квитанцию…");
  });
  const result = "Подтверждено в Sepolia. ID " + (created ?? id) + ".";
  status(result);
  if (s !== session) return;
  const input = el(kind).elements.id;
  input.value = String(created ?? id);
  try {
    await summary(s);
    await show(s, kind);
  } catch {
    status(result + " Обновите данные вручную.");
  }
}

async function show(s, kind) {
  if (s !== session) return;
  const box = el(kind + "Info");
  box.replaceChildren();
  const id = BigInt(el(kind).elements.id.value);
  const { dao, from, web3 } = s;
  const poll = kind === "poll";
  const [state, voted, block] = await Promise.all([
    (poll ? dao.getPoll(id) : dao.getTransferProposal(id)).call(),
    (poll ? dao.hasPollVoted(id, from) : dao.hasTransferVoted(id, from)).call(),
    web3.eth.getBlock("latest"),
  ]);
  if (s !== session) return;
  const expired = block.timestamp >= state.deadline;
  const end = new Date(Number(state.deadline) * 1000).toLocaleString("ru-RU");
  const line = text => box.append(text + "\n");
  function button(title, method) {
    const btn = document.createElement("button");
    btn.textContent = title;
    btn.onclick = () => run(() => submit(s, kind, method, id));
    box.append(btn);
  }
  line("ID " + id + " · Срок до " + end);
  if (voted) line("Ваш голос учтён.");
  // Право голоса определяется снимком, даже если текущий вес стал нулевым.
  if (poll) {
    state.options.forEach((name, i) => line((i + 1) + ". " + name + " · " + state.optionWeights[i]));
    if (state.finalized) {
      line(state.hasWinner ? "Победитель — " + state.options[state.winnerIndex] : "Победителя нет.");
    } else if (expired) {
      button("Завершить голосование", dao.finalizePoll(id));
    } else if (!voted) {
      state.options.forEach((_, i) => button("За вариант " + (i + 1), dao.vote(id, i)));
    }
  } else {
    line("Отправитель " + state.sender);
    line("Получатель " + state.recipient);
    line("Голосов к передаче " + state.amount);
    line("За " + state.forWeight + " · Против " + state.againstWeight);
    line(["Открыто", "Исполнено", "Срок истёк", "Конфликт"][state.status]);
    if (state.status !== 0n) return;
    if (expired) button("Закрыть по сроку", dao.closeExpiredTransfer(id));
    else if (!voted) {
      button("За", dao.voteTransfer(id, true));
      button("Против", dao.voteTransfer(id, false));
    }
  }
}

for (const kind of ["poll", "transfer"]) {
  const form = el(kind);
  form.oninput = () => el(kind + "Info").replaceChildren();
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      await show(session, kind);
      status("Данные получены из Sepolia.");
    });
  };
}

for (const name of ["newPoll", "newTransfer"]) {
  el(name).onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    run(async () => {
      const end = Math.floor(new Date(fields.get("end")).getTime() / 1000);
      if (!(end > Date.now() / 1000)) throw Error("Выберите время в будущем.");
      const { dao, web3 } = session;
      if (name === "newPoll") {
        const options = fields.get("options").split("\n").map(v => v.trim()).filter(Boolean);
        if (options.length < 2 || options.length > 10) throw Error("Введите от 2 до 10 вариантов.");
        await submit(session, "poll", dao.createPoll(options, end));
      } else {
        const recipient = fields.get("recipient");
        if (!web3.utils.isAddress(recipient)) throw Error("Проверьте адрес получателя.");
        await submit(session, "transfer", dao.proposeTransfer(recipient, fields.get("amount"), end));
      }
    });
  };
}
