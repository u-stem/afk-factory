import { describe, expect, test } from "bun:test";

import { confinementAccess } from "@/server/infrastructure/confinement/confinement-access";
import type { ConfinementScope } from "@/server/infrastructure/confinement/confinement-profile";

const DATA = "/Users/me/.local/share/afktory";
const RUN = `${DATA}/runs/r1`;
const CLONE = `${RUN}/clone.git`;
const GIT_DIR = `${CLONE}/worktrees/worktree`;

const SCOPE: ConfinementScope = {
  userHome: "/Users/me",
  privatePaths: ["/Users/me/.ssh"],
  dataFolders: [DATA],
  worktree: `${RUN}/worktree`,
  clone: CLONE,
  home: `${RUN}/home`,
  outputs: `${RUN}/out`,
  runFolders: [RUN],
  databaseFiles: ["/Users/me/Library/live.db"],
  cacheDir: `${DATA}/cache`,
  readableFolders: [`${DATA}/gh-empty`],
  systemTempFolders: ["/private/var/folders/x/T"],
  claudeTemp: null,
  deniedPorts: [23500],
};

const access = (
  scope: Partial<ConfinementScope> = {},
  seen: Partial<Parameters<typeof confinementAccess>[1]> = {},
) =>
  confinementAccess(
    { ...SCOPE, ...scope },
    { homeEntries: [], tempEntries: [], gitDir: GIT_DIR, ...seen },
  );

// codex と同じく、いちばん細かいパスの権限を選ぶ。書かない場所は、読むだけである。
function accessTo(
  path: string,
  files: ReturnType<typeof confinementAccess> = access(),
) {
  const [nearest] = [...files]
    .filter(([place]) => path === place || path.startsWith(`${place}/`))
    .toSorted(([a], [b]) => b.length - a.length);
  return nearest?.[1] ?? "read";
}

describe("confinementAccess", () => {
  test.each([
    ["the working folder", `${RUN}/worktree/src/a.ts`, "write"],
    ["the objects of the clone", `${CLONE}/objects/ab/cd`, "write"],
    ["the index of the working folder", `${GIT_DIR}/index.lock`, "write"],
    ["the home of the commands", `${RUN}/home/.npm`, "write"],
    ["the reports", `${RUN}/out/a.png`, "write"],
    ["the caches", `${DATA}/cache/bun`, "write"],
    ["the temporary folder", "/private/var/folders/x/T/a", "write"],
    ["a patch of the run", `${RUN}/pre-pr-review.patch`, "read"],
    ["the empty folder of gh", `${DATA}/gh-empty/config.yml`, "read"],
    ["a tool of the system", "/opt/homebrew/bin/rg", "read"],
    ["a hidden tool of the user", "/Users/me/.bun/bin/bun", "read"],
    ["a key of the user", "/Users/me/.ssh/id", "deny"],
    ["the database of the factory", `${DATA}/afktory.db`, "deny"],
    ["another run", `${DATA}/runs/r2/worktree/a`, "deny"],
    ["a database that was moved", "/Users/me/Library/live.db", "deny"],
    ["the log beside it", "/Users/me/Library/live.db-wal", "deny"],
    ["the lock beside it", "/Users/me/Library/live.db.lock", "deny"],
    ["the backups beside it", "/Users/me/Library/backups/a.db", "deny"],
  ] as const)("gives %s its access", (_case, path, expected) => {
    expect(accessTo(path)).toBe(expected);
  });

  // 囲いの外の git が読むので、書かせると、外でコードを動かせる。
  test.each([
    `${RUN}/worktree/.git`,
    `${CLONE}/config`,
    `${CLONE}/config.worktree`,
    `${CLONE}/commondir`,
    `${CLONE}/info/attributes`,
    `${CLONE}/objects/info/alternates`,
    `${CLONE}/worktrees/another/commondir`,
    `${GIT_DIR}/commondir`,
    `${GIT_DIR}/config.worktree`,
    `${GIT_DIR}/gitdir`,
    "/private/var/folders/x/T/xcrun_db",
  ])("does not let the commands write %s", (path) => {
    expect(accessTo(path)).toBe("read");
  });

  test.each([
    ["Documents", "deny"],
    ["ws", "deny"],
    ["Library", "read"],
    ["go", "read"],
    [".zshrc", "read"],
  ] as const)(
    "hides the folders of the home that no tool uses (%s)",
    (name, expected) => {
      const files = access({}, { homeEntries: [name] });

      expect(accessTo(`/Users/me/${name}/a`, files)).toBe(expected);
    },
  );

  test.each([
    ["claude-501", "read"],
    ["tmux-501", "read"],
    [".X11-unix", "read"],
    ["build", undefined],
  ] as const)(
    "does not let the commands write what programs outside keep in the shared folder (%s)",
    (name, expected) => {
      const files = access({}, { tempEntries: [name] });

      expect(files.get(`/private/tmp/${name}`)).toBe(expected);
    },
  );

  test("lets the commands write their own folder even among the files of other programs", () => {
    const worktree = "/private/tmp/claude-501/run/worktree";
    const files = access({ worktree }, { tempEntries: ["claude-501"] });

    expect(accessTo(`${worktree}/a`, files)).toBe("write");
  });

  // 断ると、どのコマンドも `/dev/null` を使えない。
  test("leaves /dev/null alone when a private file is a link to it", () => {
    expect(access({ privatePaths: ["/dev/null"] }).has("/dev/null")).toBe(
      false,
    );
  });
});
