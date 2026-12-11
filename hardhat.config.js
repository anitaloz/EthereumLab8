import { createRequire } from "node:module";
import nodeTestRunner from "@nomicfoundation/hardhat-node-test-runner";
import { defineConfig } from "hardhat/config";

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [nodeTestRunner],
  solidity: {
    version: "0.8.34",
    path: require.resolve("solc/soljson.js"),
  },
});
