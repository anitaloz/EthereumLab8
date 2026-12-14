import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { Wallet } from "ethers";

export async function readPassword(confirm = true) {
  if (!process.stdin.isTTY) throw new Error();
  // Не выводим вводимые символы и не передаём пароль аргументом командной строки.
  const silent = new Writable({ write(chunk, encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
  try {
    process.stderr.write("Пароль для четырёх тестовых ключей (минимум 16 символов): ");
    const password = await input.question("");
    if (!confirm) return password;
    process.stderr.write("\nПовторите пароль: ");
    const confirmation = await input.question("");
    if (password !== confirmation || password.trim().length < 16) throw new Error();
    return password;
  } finally {
    input.close();
    process.stderr.write("\n");
  }
}

export async function createTestAccounts(directory, password) {
  if (password.trim().length < 16) throw new Error();
  // Без recursive: существующий каталог, даже неполный, никогда не перезаписываем.
  await mkdir(directory, { mode: 0o700 });
  const addresses = [];
  for (let i = 1; i <= 4; i++) {
    const wallet = new Wallet(Wallet.createRandom().privateKey);
    const encrypted = await wallet.encrypt(password);
    await writeFile(join(directory, `account-${i}.keystore.json`), encrypted, {
      flag: "wx", mode: 0o600,
    });
    addresses.push(wallet.address);
  }

  // Получатель не входит в массив учредителей: DAOBase запрещает нулевой вес.
  const distribution = {
    chainId: 11155111,
    initialFounders: addresses.slice(0, 3),
    initialWeights: [50, 30, 20],
    recipient: addresses[3],
  };
  await writeFile(join(directory, "distribution.json"), JSON.stringify(distribution, null, 2), {
    flag: "wx", mode: 0o600,
  });
  return addresses;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const password = await readPassword();
    const addresses = await createTestAccounts(join(homedir(), ".dao-sepolia"), password);
    for (const address of addresses) console.log(address);
  } catch (error) {
    // Ошибки библиотек могут содержать аргументы вызова.
    console.error(error.code === "EEXIST"
      ? "Хранилище уже существует. Перезапись запрещена."
      : "Создание прервано. Проверьте терминал, пароль и каталог .dao-sepolia.");
    process.exitCode = 1;
  }
}
