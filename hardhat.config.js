import { createRequire } from "node:module";
import nodeTestRunner from "@nomicfoundation/hardhat-node-test-runner";
import { configVariable, defineConfig } from "hardhat/config";

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [nodeTestRunner],
  networks: {
    sepolia: {
      type: "http",
      chainId: 11155111,
      url: configVariable("SEPOLIA_RPC_URL"),
      // Подписанты остаются в зашифрованных файлах до отдельного разблокирования.
      accounts: [],
    },
  },
  solidity: {
    version: "0.8.34",
    path: require.resolve("solc/soljson.js"),
  },
});
