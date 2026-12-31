import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { createSbxTemplates } from "@/server/infrastructure/sandbox/sbx-templates";

const BUN = { path: "/mac/bun", version: "1.5.0" };

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sbx-templates-"));
  mkdirSync(join(folder, "templates"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// ひな形を、`templates` のフォルダのファイル(名前は ID)で持つ、偽の sbx。
// 呼ばれた操作を1行ずつ控える。手順の文は長いので、`recipe` とだけ控える。`script` は、答える前に流す `sh` で、`$did` に操作が入る。
function templatesWith(
  script = "",
  options: Partial<Parameters<typeof createSbxTemplates>[0]> = {},
) {
  const command = join(folder, "sbx");
  writeFileSync(
    command,
    `#!/bin/sh
shift
did="$1"; [ "$1" = template ] && did="$1 $2"
templates="${folder}/templates"
if [ "$did" = exec ]; then echo "exec $3 \${7:-wait}\${8:+ $8 $9 \${10}}"; else echo "$*"; fi >> "${folder}/calls"
${script}
case "$did" in
  ls) cat "${folder}/boxes" 2>/dev/null || echo "[]" ;;
  "template ls") echo "[$(cat "$templates"/* 2>/dev/null | paste -sd , -)]" ;;
  "template save") echo "{\\"id\\":\\"new\\",\\"repository\\":\\"docker.io/library/\${4%%:*}\\",\\"tag\\":\\"\${4##*:}\\"}" > "$templates/new" ;;
  "template rm") rm "$templates/$4" ;;
esac
`,
  );
  chmodSync(command, 0o755);
  return createSbxTemplates({
    command,
    env: { PATH: "/usr/bin:/bin" },
    claudeVersion: async () => "2.1.358",
    bun: BUN,
    repository: "afktory",
    ...options,
  });
}

function place(id: string, repository: string, tag = "old") {
  writeFileSync(
    join(folder, "templates", id),
    `${JSON.stringify({ id, repository: `docker.io/library/${repository}`, tag })}\n`,
  );
}

const calls = () =>
  readFileSync(join(folder, "calls"), "utf8")
    .replaceAll(/afk-template-[0-9a-f]{8}/g, "VM")
    .trimEnd()
    .split("\n");
const templateIds = () => readdirSync(join(folder, "templates"));

async function nameOf(templates: ReturnType<typeof createSbxTemplates>) {
  const prepared = await templates.prepare();
  return prepared.ok ? prepared.template : prepared.output;
}

describe("prepare of createSbxTemplates", () => {
  test("names the template after the factory", async () => {
    expect(await nameOf(templatesWith())).toMatch(/^afktory:[0-9a-f]{16}$/);
  });

  // 動いている VM は、保存できない。
  test("installs the tools, stops the VM, saves it and removes it", async () => {
    const name = await nameOf(templatesWith());

    const done = calls();
    expect(done.slice(done.indexOf("run --detach --name VM") + 1)).toEqual([
      "exec VM wait",
      "exec VM recipe /mac/bun 1.5.0 2.1.358",
      "stop VM",
      `template save VM ${name}`,
      "rm --force VM",
    ]);
  });

  test("closes the ports of the Mac to the VM that it builds", async () => {
    await templatesWith().prepare();

    expect(calls().filter((call) => call.includes(" allow "))).toEqual([
      "policy allow network --sandbox VM **:443,**:80",
    ]);
  });

  test("uses the template that is already there", async () => {
    const templates = templatesWith();
    const name = await nameOf(templates);
    rmSync(join(folder, "calls"));

    expect([await nameOf(templates), calls()]).toEqual([
      name,
      ["template ls --json", "ls --json"],
    ]);
  });

  test.each([
    ["claude", { claudeVersion: async () => "2.1.359" }],
    ["Bun", { bun: { ...BUN, version: "1.5.1" } }],
    ["the place of Bun", { bun: { ...BUN, path: "/mac/other/bun" } }],
  ])("builds another one when %s changed", async (_what, change) => {
    const before = await nameOf(templatesWith());

    expect(await nameOf(templatesWith("", change))).not.toBe(before);
  });

  test("removes the templates of an earlier recipe, but not those of others", async () => {
    place("old", "afktory");
    place("other", "sandbox-kit-assembled");

    await templatesWith().prepare();

    expect(templateIds().toSorted()).toEqual(["new", "other"]);
  });

  // 作る途中でサーバーが強制終了すると、残るため。新しいものは、別のサーバーが作っている最中かもしれない。
  test("removes a VM that an earlier build left behind", async () => {
    const box = (name: string, minutesAgo: number) => ({
      name,
      status: "running",
      cpus: 2,
      memory_mib: 2048,
      created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      mounts: ["/runs/1/worktree:/runs/1/worktree"],
    });
    writeFileSync(
      join(folder, "boxes"),
      JSON.stringify([
        box("afk-template-old", 61),
        box("afk-template-new", 30),
        box("afk-run-1", 61),
      ]),
    );

    await templatesWith().prepare();

    expect(calls().filter((call) => /^rm .*-(old|new|1)$/.test(call))).toEqual([
      "rm --force afk-template-old",
    ]);
  });

  test("goes on when it cannot tell what was left behind", async () => {
    const templates = templatesWith();
    const name = await nameOf(templates);
    writeFileSync(join(folder, "boxes"), "not a list");

    expect(await nameOf(templates)).toBe(name);
  });

  test("leaves no VM behind when the server stops its commands", async () => {
    const registry = createProcessRegistry();
    const templates = templatesWith(
      `if [ "$did" = exec ]; then touch "${folder}/started"; exec sleep 60; fi
if [ "$did" = rm ]; then sleep 0.2; touch "${folder}/removed"; fi`,
      { registry },
    );
    const preparing = templates.prepare();
    while (!existsSync(join(folder, "started"))) await Bun.sleep(5);

    registry.stopAll();

    expect([(await preparing).ok, existsSync(join(folder, "removed"))]).toEqual(
      [false, true],
    );
  });

  test("builds only once when it is asked twice", async () => {
    const templates = templatesWith();

    await Promise.all([templates.prepare(), templates.prepare()]);

    expect(calls().filter((call) => call.startsWith("create "))).toHaveLength(
      1,
    );
  });

  test("tries again after a failure", async () => {
    const templates = templatesWith(
      `if [ "$did" = exec ] && [ ! -e "${folder}/tried" ]; then touch "${folder}/tried"; exit 1; fi`,
    );
    await templates.prepare();

    expect((await templates.prepare()).ok).toBe(true);
  });

  test.each([
    ["the VM cannot be made", "create"],
    ["the tools cannot be installed", "exec"],
    ["the VM cannot be saved", "template save"],
  ])("removes the VM and keeps the old template when %s", async (_case, at) => {
    place("old", "afktory");
    const templates = templatesWith(
      `if [ "$did" = "${at}" ]; then echo broken >&2; exit 1; fi`,
    );

    const outcome = await templates.prepare();

    expect([outcome, calls().at(-1), templateIds()]).toEqual([
      { ok: false, reason: "refused", output: "broken\n" },
      "rm --force VM",
      ["old"],
    ]);
  });

  test("builds nothing when the version of claude cannot be read", async () => {
    const templates = templatesWith("", { claudeVersion: async () => null });

    expect([
      await templates.prepare(),
      existsSync(join(folder, "calls")),
    ]).toEqual([
      {
        ok: false,
        reason: "refused",
        output: "the version of claude could not be read",
      },
      false,
    ]);
  });

  test("builds nothing when the list of templates cannot be read", async () => {
    const templates = templatesWith(
      `if [ "$did" = "template ls" ]; then echo '{}'; exit 0; fi`,
    );

    expect([await templates.prepare(), calls()]).toEqual([
      {
        ok: false,
        reason: "refused",
        output: "the list of templates could not be read",
      },
      ["template ls --json"],
    ]);
  });

  test("tells that sbx is not installed", async () => {
    const templates = templatesWith("", { command: join(folder, "missing") });

    expect(await templates.prepare()).toMatchObject({
      reason: "not_installed",
    });
  });

  test("keeps the new template when an old one cannot be removed", async () => {
    place("old", "afktory");
    const templates = templatesWith(
      `if [ "$did" = "template rm" ]; then exit 1; fi`,
    );

    expect((await templates.prepare()).ok).toBe(true);
  });
});

describe("removeAll of createSbxTemplates", () => {
  test("removes only what the factory made", async () => {
    place("one", "afktory", "one");
    place("two", "afktory", "two");
    place("other", "sandbox-kit-assembled");

    const outcome = await templatesWith().removeAll();

    expect([outcome, templateIds()]).toEqual([{ ok: true }, ["other"]]);
  });

  test("tells that a template could not be removed, and removes the others", async () => {
    place("one", "afktory");
    place("two", "afktory");
    const templates = templatesWith(
      `if [ "$did $4" = "template rm one" ]; then echo busy; exit 1; fi`,
    );

    expect([await templates.removeAll(), templateIds()]).toEqual([
      { ok: false, reason: "refused", output: "busy\n" },
      ["one"],
    ]);
  });

  test("removes the template that is being built", async () => {
    const templates = templatesWith();
    const preparing = templates.prepare();

    await templates.removeAll();

    expect([(await preparing).ok, templateIds()]).toEqual([true, []]);
  });

  test("tells that the templates could not be listed", async () => {
    const templates = templatesWith("", { command: join(folder, "missing") });

    expect(await templates.removeAll()).toMatchObject({
      reason: "not_installed",
    });
  });
});
