import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const rootDir = process.cwd();
const lockPath = path.join(rootDir, ".next", "dev", "lock");
const startupHost = process.env.HOST ?? "0.0.0.0";
const startupPort = Number(process.env.PORT ?? 3000);

async function main() {
  await cleanupPreviousDevServer();

  const child = spawn(
    process.execPath,
    ["--import", "tsx", "server.ts"],
    {
      cwd: rootDir,
      env: process.env,
      stdio: "inherit",
    },
  );

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on("SIGINT", forwardSignal);
  process.on("SIGTERM", forwardSignal);

  child.on("exit", (code, signal) => {
    process.off("SIGINT", forwardSignal);
    process.off("SIGTERM", forwardSignal);

    if (signal) {
      process.kill(process.pid, signal);
      return;
    }

    process.exit(code ?? 0);
  });
}

async function cleanupPreviousDevServer() {
  const lockInfo = readLockInfo();

  if (!lockInfo) {
    return;
  }

  const targetHost = normalizeHost(lockInfo.hostname);
  const processAlive = isProcessAlive(lockInfo.pid);
  const portListening = await canConnect(targetHost, lockInfo.port);
  const likelyManagedProcess = processAlive
    ? isLikelyTradingUiDevServer(lockInfo.pid)
    : false;

  if (!processAlive && !portListening) {
    clearLockfile();
    return;
  }

  if (processAlive && likelyManagedProcess) {
    console.log(
      `> Stopping previous trading_ui dev server on ${lockInfo.appUrl} (PID ${lockInfo.pid})`,
    );
    await terminateProcess(lockInfo.pid);
  } else if (processAlive && !likelyManagedProcess) {
    console.log(
      `> Found an existing PID ${lockInfo.pid} in .next/dev/lock, but it does not look like this repo's dev server.`,
    );
    console.log("> Leaving that process alone and clearing stale lock metadata.");
  }

  const portReleased = await waitForPortRelease(targetHost, lockInfo.port);
  if (!portReleased) {
    throw new Error(
      `Port ${lockInfo.port} is still busy after stopping the previous dev server.`,
    );
  }

  clearLockfile();
}

function readLockInfo() {
  try {
    const content = fs.readFileSync(lockPath, "utf8");
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function clearLockfile() {
  fs.rmSync(lockPath, { force: true });
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function isLikelyTradingUiDevServer(pid) {
  if (process.platform !== "linux") {
    return true;
  }

  try {
    const processCwd = fs.realpathSync(`/proc/${pid}/cwd`);
    const commandLine = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");

    return (
      processCwd === rootDir &&
      (commandLine.includes("server.ts") || commandLine.includes("next"))
    );
  } catch {
    return false;
  }
}

async function terminateProcess(pid) {
  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error?.code !== "ESRCH") {
      throw error;
    }
  }

  const stoppedGracefully = await waitForProcessExit(pid, 4000);
  if (stoppedGracefully) {
    return;
  }

  console.log(`> Previous dev server did not stop after SIGTERM, forcing stop`);

  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (error?.code !== "ESRCH") {
      throw error;
    }
  }

  const stoppedForcefully = await waitForProcessExit(pid, 2000);
  if (!stoppedForcefully) {
    throw new Error(`Could not stop existing dev server process ${pid}.`);
  }
}

async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }

    await sleep(150);
  }

  return !isProcessAlive(pid);
}

async function waitForPortRelease(host, port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (!(await canConnect(host, port))) {
      return true;
    }

    await sleep(150);
  }

  return !(await canConnect(host, port));
}

function canConnect(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({
      host,
      port,
    });

    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };

    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.setTimeout(400, () => finish(false));
  });
}

function normalizeHost(hostname) {
  if (!hostname || hostname === "0.0.0.0" || hostname === "::") {
    return startupHost === "0.0.0.0" ? "127.0.0.1" : startupHost;
  }

  if (hostname === "localhost") {
    return "127.0.0.1";
  }

  return hostname;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

main().catch((error) => {
  console.error(
    error instanceof Error ? `> ${error.message}` : "> Failed to start dev server.",
  );
  process.exit(1);
});
