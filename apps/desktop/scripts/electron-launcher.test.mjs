import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { assert, it } from "vite-plus/test";

// Supply inert imports so the real startup runs without launching Electron or signalling processes.
async function runDevElectronStartup({
  desktopDir = "/repo/apps/desktop",
  spawnSync,
  spawn,
  ...context
}) {
  const source = NodeFS.readFileSync(new URL("./dev-electron.mjs", import.meta.url), "utf8");
  await NodeVM.runInNewContext(
    `(async () => { ${source.replace(/^import\s[\s\S]*?;\n/gm, "")} })()`,
    {
      NodeChildProcess: {
        execFileSync: () => undefined,
        spawnSync: spawnSync ?? (() => undefined),
        spawn: spawn ?? (() => new NodeEvents.EventEmitter()),
      },
      NodeFS: { watch: () => ({ close: () => undefined }) },
      NodeOS: { platform: () => "linux" },
      NodePath,
      desktopDir,
      resolveDevProtocolClient: () => null,
      resolveElectronLaunchCommand: (args) => ({ electronPath: "electron", args }),
      waitForResources: async () => undefined,
      URL,
      ...makeFakeClock(),
      process: {
        pid: 23456,
        env: { VITE_DEV_SERVER_URL: "http://localhost:1234" },
        execPath: "node",
        ppid: 1,
        once: () => undefined,
      },
      ...context,
    },
  );
}

function makeFakeClock() {
  let now = 0;
  let timers = [];
  const schedule = (callback, delay, repeat) => {
    const timer = { callback, due: now + (delay ?? 0), repeat: repeat ? (delay ?? 0) : null };
    timer.handle = { unref: () => timer.handle, ref: () => timer.handle };
    timers.push(timer);
    return timer.handle;
  };
  const clear = (handle) => {
    timers = timers.filter((timer) => timer.handle !== handle);
  };
  const flushMicrotasks = async () => {
    for (let index = 0; index < 50; index += 1) await Promise.resolve();
  };
  return {
    setTimeout: (callback, delay) => schedule(callback, delay, false),
    setInterval: (callback, delay) => schedule(callback, delay, true),
    clearTimeout: clear,
    clearInterval: clear,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await flushMicrotasks();
        const next = timers
          .filter((timer) => timer.due <= end)
          .toSorted((a, b) => a.due - b.due)[0];
        if (!next) break;
        now = next.due;
        if (next.repeat === null) clear(next.handle);
        else next.due = now + Math.max(next.repeat, 1);
        next.callback();
      }
      now = end;
      await flushMicrotasks();
    },
  };
}

it.each([
  "/tmp/t3-feature.one/apps/desktop",
  "/tmp/t3-feature.one [two](three)+?^${four}|back\\slash*/apps/desktop",
])("dev cleanup signals only its owned process tree: %s", async (desktopDir) => {
  const clock = makeFakeClock();
  const treeSignals = [];
  const signals = [];
  const handlers = new Map();
  const exitCodes = [];
  const child = new NodeEvents.EventEmitter();
  child.pid = 12345;
  child.kill = (signal) => {
    signals.push(signal);
    child.emit("exit", 0, signal);
  };
  await runDevElectronStartup({
    ...clock,
    desktopDir,
    spawnSync: (command, args) => treeSignals.push([command, ...args]),
    spawn: () => child,
    process: {
      pid: 23456,
      ppid: 1,
      env: { VITE_DEV_SERVER_URL: "http://localhost:1234" },
      execPath: "node",
      once: (event, handler) => handlers.set(event, handler),
      exit: (code) => exitCodes.push(code),
    },
  });
  assert.deepEqual(treeSignals, []);
  handlers.get("SIGTERM")();
  await clock.advance(5_000);
  assert.deepEqual(exitCodes, [143]);
  assert.deepEqual(signals, ["SIGTERM"]);
  assert.deepEqual(treeSignals, [
    ["pkill", "-TERM", "-P", "12345"],
    ["pkill", "-TERM", "-P", "23456"],
    ["pkill", "-KILL", "-P", "23456"],
  ]);
});
