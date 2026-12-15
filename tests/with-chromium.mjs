// Own the Windows browser outside the timed workers. Each connection owns
// its contexts. Disconnecting a client leaves the server for the next test.
import { spawn } from "node:child_process";
import { once } from "node:events";

const args = process.argv.slice(2);
if (args[0] === "--suite") args.splice(0, 1, process.env.npm_execpath, "run", "test:all");
const env = { ...process.env };
let server;
if (process.platform === "win32" && !env.NTH_TEST_CHROMIUM_WS) {
  const { chromium } = await import("playwright");
  server = await chromium.launchServer({
    host: "127.0.0.1",
    executablePath: env.NTH_CHROMIUM || undefined,
  });
  env.NTH_TEST_CHROMIUM_WS = server.wsEndpoint();
}

try {
  const child = spawn(process.execPath, args, { stdio: "inherit", env });
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} finally {
  if (server) await server.close();
}
