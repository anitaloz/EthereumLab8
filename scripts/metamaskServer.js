import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { pathToFileURL } from "node:url";

export async function serve(abi, port = 4173) {
  // Раздаём только эти ресурсы, без доступа к репозиторию и домашнему каталогу.
  const routes = new Map([["/abi.json", ["application/json", JSON.stringify(abi)]]]);
  for (const [url, type, path] of [
    ["/", "text/html", "../frontend/index.html"],
    ["/app.js", "text/javascript", "../frontend/app.js"],
    ["/wallet.js", "text/javascript", "../frontend/wallet.js"],
    ["/style.css", "text/css", "../frontend/style.css"],
    ["/web3.js", "text/javascript", "../node_modules/web3/dist/web3.min.js"],
  ]) {
    routes.set(url, [type, await readFile(new URL(path, import.meta.url))]);
  }
  const server = createServer((req, res) => {
    const asset = routes.get(req.url);
    if (!asset || req.method !== "GET" || req.headers.host !== "127.0.0.1:" + server.address().port) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": asset[0] + "; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end(asset[1]);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  console.log("Откройте в браузере с MetaMask http://127.0.0.1:" + server.address().port + "/");
  return server;
}

// При импорте в тестах сервер запускается отдельно на свободном порту.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const artifact = new URL("../artifacts/contracts/DAO.sol/DAO.json", import.meta.url);
  const { abi } = JSON.parse(await readFile(artifact, "utf8"));
  await serve(abi);
}
