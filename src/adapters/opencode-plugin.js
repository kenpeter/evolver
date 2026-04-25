const path = require("path");
const fs = require("fs");
const os = require("os");

function findEvolverRoot() {
  const envPath = process.env.EVOLVER_ROOT;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [
    path.join(os.homedir(), "Documents/work/evolver"),
    path.join(os.homedir(), "work/evolver"),
    path.join(os.homedir(), "evolver"),
    "/usr/local/share/evolver",
    "/opt/evolver",
  ];

  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "src/adapters/scripts/evolver-session-start.js"))) {
      return c;
    }
  }
  return null;
}

export const EvolverPlugin = async ({ project, client, $, directory, worktree }) => {
  const evolverRoot = findEvolverRoot();
  if (!evolverRoot) {
    await client.app.log({
      body: {
        service: "evolver-plugin",
        level: "warn",
        message: "Evolver not found. Set EVOLVER_ROOT or install to ~/Documents/work/evolver",
      },
    });
    return {};
  }

  const scriptsDir = path.join(evolverRoot, "src/adapters/scripts");
  const sessionStartScript = path.join(scriptsDir, "evolver-session-start.js");
  const sessionEndScript = path.join(scriptsDir, "evolver-session-end.js");
  const signalDetectScript = path.join(scriptsDir, "evolver-signal-detect.js");

  const runScript = async (scriptPath, env = {}) => {
    try {
      const result = await $`node ${scriptPath}`
        .env({ ...process.env, ...env, EVOLVER_ROOT: evolverRoot })
        .cwd(directory)
        .quiet();
      return result;
    } catch (e) {
      await client.app.log({
        body: {
          service: "evolver-plugin",
          level: "warn",
          message: `Evolver script failed: ${scriptPath}`,
          extra: { error: e.message },
        },
      });
      return null;
    }
  };

  return {
    "session.created": async () => {
      await runScript(sessionStartScript, {
        EVOLVER_SESSION_START_DEDUP: "1",
      });
    },

    "session.idle": async () => {
      await runScript(sessionEndScript);
    },

    "tool.execute.after": async (input, output) => {
      const writeTools = ["write", "edit", "write_file", "edit_file"];
      if (writeTools.includes(input.tool)) {
        await runScript(signalDetectScript);
      }
    },

    "command.executed": async () => {
      // Optional: detect signals after shell commands too
      // await runScript(signalDetectScript);
    },
  };
};
