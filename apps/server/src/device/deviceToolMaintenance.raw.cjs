// oxlint-disable t3code/no-global-process-runtime -- This script runs on the device host without T3 dependencies.
const maintenanceFs = require("node:fs");
const maintenancePath = require("node:path");
const maintenanceAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
};
async function withToolMaintenance(root, operation) {
  maintenanceFs.mkdirSync(root, { recursive: true });
  const lock = maintenancePath.join(root, ".maintenance-lock");
  const nonce = require("node:crypto").randomUUID();
  const ownerFile = process.pid + "." + nonce + ".json";
  const candidate = lock + "." + nonce;
  const holder = { pid: process.pid };
  const deadline = Date.now() + 30000;
  const removeEmptyLock = () => {
    try {
      maintenanceFs.rmdirSync(lock);
    } catch (error) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST", "EPERM"].includes(error.code)) throw error;
    }
  };
  maintenanceFs.mkdirSync(candidate);
  try {
    maintenanceFs.writeFileSync(maintenancePath.join(candidate, ownerFile), JSON.stringify(holder));
    while (true) {
      try {
        // Publish a populated directory atomically; rename cannot replace another populated lock.
        maintenanceFs.renameSync(candidate, lock);
        break;
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(error.code)) throw error;
        let files = [];
        try {
          files = maintenanceFs.readdirSync(lock);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (files.length === 1) {
          const previousFile = maintenancePath.join(lock, files[0]);
          let previous;
          try {
            previous = JSON.parse(maintenanceFs.readFileSync(previousFile, "utf8"));
          } catch {}
          if (
            Number.isSafeInteger(previous?.pid) &&
            previous.pid > 0 &&
            !maintenanceAlive(previous.pid)
          ) {
            // The unique filename belongs only to that owner. Never unlink a replacement owner's file.
            try {
              maintenanceFs.unlinkSync(previousFile);
            } catch (error) {
              if (error.code !== "ENOENT") throw error;
            }
          }
        }
        // A concurrent acquirer publishes its owner file with the directory, so this cannot remove it.
        removeEmptyLock();
        if (Date.now() >= deadline)
          throw Error(
            "Device tool maintenance is locked. Retry when the other operation finishes.",
            { cause: error },
          );
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    try {
      return operation();
    } finally {
      maintenanceFs.unlinkSync(maintenancePath.join(lock, ownerFile));
      removeEmptyLock();
    }
  } finally {
    maintenanceFs.rmSync(candidate, { recursive: true, force: true });
  }
}
// oxlint-disable-next-line no-unused-vars -- The command appended by the device host calls this function.
function pruneTools(root, specs, flat) {
  return withToolMaintenance(root, () => {
    // Keep installs used by any running helper, including older T3 releases.
    const scan =
      process.platform === "win32"
        ? require("node:child_process").spawnSync(
            (process.env.SystemRoot || process.env.windir || "C:\\Windows") +
              "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine",
            ],
            { encoding: "utf8", timeout: 10000 },
          )
        : require("node:child_process").spawnSync("ps", ["-ax", "-o", "command="], {
            encoding: "utf8",
            timeout: 10000,
          });
    if (scan.status !== 0 || !scan.stdout) return;
    for (const [name, required] of specs) {
      const parent = flat ? root : maintenancePath.join(root, name);
      let names;
      try {
        names = maintenanceFs.readdirSync(parent);
      } catch {
        continue;
      }
      const completed = [];
      for (const item of names) {
        const version = flat
          ? item.startsWith(name + "@")
            ? item.slice(name.length + 1)
            : ""
          : item;
        if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) continue;
        const directory = maintenancePath.join(parent, item);
        try {
          if (!maintenanceFs.lstatSync(directory).isDirectory()) continue;
          if (
            maintenanceFs
              .readFileSync(maintenancePath.join(directory, ".install-complete"), "utf8")
              .trim() !== version
          )
            continue;
          completed.push({
            version,
            directory,
            modified: maintenanceFs.statSync(maintenancePath.join(directory, ".install-complete"))
              .mtimeMs,
          });
        } catch {}
      }
      // Never prune until the required install has completed. Retain the last other successful install.
      if (!completed.some((value) => value.version === required)) continue;
      const previous = completed
        .filter((value) => value.version !== required)
        .sort(
          (a, b) =>
            b.modified - a.modified || b.version.localeCompare(a.version, "en", { numeric: true }),
        )[0]?.version;
      for (const { version, directory } of completed) {
        if (
          version === required ||
          version === previous ||
          scan.stdout.includes(directory + maintenancePath.sep)
        )
          continue;
        maintenanceFs.rmSync(directory, { recursive: true, force: true });
      }
    }
  });
}
const AGENT_DEVICE_KEEP_APP_PATCHES = [
  {
    file: ["dist", "src", "flag-registry.js"],
    check: "`--keep-app`",
    replacements: [
      [
        "{key:`shutdown`,names:[`--shutdown`],type:`boolean`,usageLabel:`--shutdown`,usageDescription:`close, disconnect: also shut down the session device where supported; a Limrun instance agent-device created is deleted with its data, an attached one keeps running. close also releases a lease or attachment kept on close`,projectConfig:!0,recorded:!1}",
        "{key:`shutdown`,names:[`--shutdown`],type:`boolean`,usageLabel:`--shutdown`,usageDescription:`close, disconnect: also shut down the session device where supported; a Limrun instance agent-device created is deleted with its data, an attached one keeps running. close also releases a lease or attachment kept on close`,projectConfig:!0,recorded:!1},{key:`keepApp`,names:[`--keep-app`],type:`boolean`,usageLabel:`--keep-app`,usageDescription:`close: detach from the session without terminating the foreground app`,projectConfig:!1,recorded:!1}",
      ],
    ],
  },
  {
    file: ["dist", "src", "src2.js"],
    check: "keepApp:t.keepApp",
    replacements: [
      [
        "shutdown:I(`Shutdown the session/device where supported, even one this session did not boot.`),saveScript:",
        "shutdown:I(`Shutdown the session/device where supported, even one this session did not boot.`),keepApp:I(`Detach from the session without terminating the foreground app.`),saveScript:",
      ],
      [
        "ms={positionalArgs:[`app?`],allowedFlags:[`saveScript`,`force`,`shutdown`]",
        "ms={positionalArgs:[`app?`],allowedFlags:[`saveScript`,`force`,`shutdown`,`keepApp`]",
      ],
      [
        "_s=(e,t)=>({...b(t),app:e[0],shutdown:t.shutdown,saveScript:t.saveScript,force:t.force})",
        "_s=(e,t)=>({...b(t),app:e[0],shutdown:t.shutdown,keepApp:t.keepApp,saveScript:t.saveScript,force:t.force})",
      ],
      [
        "relaunch:e.relaunch,shutdown:e.shutdown,saveScript:e.saveScript",
        "relaunch:e.relaunch,shutdown:e.shutdown,keepApp:e.keepApp,saveScript:e.saveScript",
      ],
    ],
  },
  {
    file: ["dist", "src", "session2.js"],
    check: "e.flags?.keepApp===!0",
    replacements: [
      [
        "function Po(e,t){if(e.positionals&&e.positionals.length>0)return e.positionals;if(ur(t))return[];if(t.appProvenance!==`attached`)return t.appBundleId?[t.appBundleId]:void 0}",
        "function Po(e,t){if(e.positionals&&e.positionals.length>0)return e.positionals;if(e.flags?.keepApp===!0)return;if(ur(t))return[];if(t.appProvenance!==`attached`)return t.appBundleId?[t.appBundleId]:void 0}",
      ],
    ],
  },
];
// oxlint-disable-next-line no-unused-vars -- Called by sshDevice.raw.cjs when preparing agent-device.
function patchAgentDeviceKeepApp(packageDir) {
  const pending = [];
  for (const patch of AGENT_DEVICE_KEEP_APP_PATCHES) {
    const filePath = maintenancePath.join(packageDir, ...patch.file);
    let content;
    try {
      content = maintenanceFs.readFileSync(filePath, "utf8");
    } catch {
      return false;
    }
    if (content.includes(patch.check)) continue;
    let updated = content;
    for (const [from, to] of patch.replacements) {
      if (updated.split(from).length !== 2) return false;
      updated = updated.replace(from, to);
    }
    pending.push([filePath, updated]);
  }
  for (const [filePath, updated] of pending) {
    const tempPath = filePath + ".keepapp-" + process.pid + "-" + Date.now() + ".tmp";
    maintenanceFs.writeFileSync(tempPath, updated, "utf8");
    maintenanceFs.renameSync(tempPath, filePath);
  }
  return true;
}
