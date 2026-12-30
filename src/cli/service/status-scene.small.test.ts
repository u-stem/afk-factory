import { describe, expect, test } from "bun:test";

import { createStyle } from "@/cli/lib/style";
import type { StatusReport } from "@/cli/service/service";
import { statusScene } from "@/cli/service/status-scene";

const BASE: StatusReport = {
  installed: true,
  loaded: true,
  running: true,
  pid: 40901,
  runs: 1,
  lastExit: null,
  checkout: "/Users/example/afk",
  bun: "/Users/example/bun",
  locations: {
    port: 23500,
    database: "/Users/example/a.db",
    dataDir: "/Users/example/data",
    login: "/Users/example/claude",
  },
  server: { tag: "v0.27.0", commit: "abcdef0123" },
  update: null,
  definition: "/Users/example/afk.plist",
  log: "/Users/example/server.log",
  updateLog: "/Users/example/update.log",
  problems: [],
};

const STYLE = createStyle(false, true);

function scene(
  overrides: Partial<StatusReport> = {},
  width: number | null = 80,
) {
  return statusScene(
    { ...BASE, ...overrides },
    {
      style: STYLE,
      width: width ?? undefined,
      place: (path) => path.replace("/Users/example", "~"),
    },
  );
}

describe("statusScene first line", () => {
  test("tells the version, the pid and the address of a service that runs", () => {
    expect(scene()[0]).toBe(
      "  ✓ 動いています  v0.27.0 (abcdef0) · pid 40901 · http://127.0.0.1:23500",
    );
  });

  test("tells only what it knows", () => {
    expect(scene({ server: null, pid: null, locations: null })[0]).toBe(
      "  ✓ 動いています",
    );
  });

  test("shows a service that stopped by itself as a failure", () => {
    expect(scene({ running: false })[0]).toBe(
      "  ✗ 止まっています  読み込み済み",
    );
  });

  test("shows a service that was stopped with a dash", () => {
    expect(scene({ running: false, loaded: false })[0]).toBe(
      "  - 止まっています",
    );
  });

  test("asks for a hand when it cannot read whether it runs", () => {
    expect(scene({ running: null })[0]).toBe("  ! 動いているかは不明です");
  });

  test("shows a service that is not installed with a dash", () => {
    expect(scene({ installed: false, loaded: false, running: false })[0]).toBe(
      "  - 入っていません",
    );
  });

  test("tells a definition that is gone but still loaded", () => {
    expect(scene({ installed: false, loaded: true, running: true })[0]).toBe(
      "  ! 入っていません  ただし、launchd には読み込まれています",
    );
  });
});

describe("statusScene problems", () => {
  test("puts each problem under the first line with a mark", () => {
    expect(scene({ problems: ["ひとつめ", "ふたつめ"] }).slice(1, 3)).toEqual([
      "  ! ひとつめ",
      "  ! ふたつめ",
    ]);
  });

  test("wraps a long problem under its own text", () => {
    const lines = scene({ problems: ["あいうえおかきくけこ"] }, 14);

    expect(lines.slice(1, 3)).toEqual(["  ! あいうえお", "    かきくけこ"]);
  });

  test("does not wrap when the width is unknown", () => {
    const lines = scene({ problems: ["あいうえおかきくけこ"] }, null);

    expect(lines[1]).toBe("  ! あいうえおかきくけこ");
  });

  test("paints the command of a problem", () => {
    const colored = statusScene(
      { ...BASE, problems: ["afktory service logs で確認してください。"] },
      { style: createStyle(true), width: 80, place: (path) => path },
    );

    expect(colored[1]).toContain("\u001b[36mafktory service logs\u001b[39m");
  });
});

describe("statusScene places", () => {
  test("lists the places of a service that is installed", () => {
    expect(scene().slice(2)).toEqual([
      "    定義               ~/afk.plist",
      "    チェックアウト     ~/afk",
      "    Bun                ~/bun",
      "    データベース       ~/a.db",
      "    データのフォルダ   ~/data",
      "    Claude のログイン  ~/claude",
      "    ログ               ~/server.log",
    ]);
  });

  test("adds the last exit and the port of a service that does not run", () => {
    const text = scene({ running: false, lastExit: "75" }).join("\n");

    expect(text).toContain("最後の終了         終了コード 75");
  });

  test("tells the port when the first line has no address", () => {
    expect(scene({ running: false, lastExit: "75" }).join("\n")).toContain(
      "ポート             23500",
    );
  });

  test("tells the places that it cannot read as unknown", () => {
    const text = scene({
      running: false,
      checkout: null,
      bun: null,
      locations: null,
    }).join("\n");

    expect(text).toContain("チェックアウト     不明");
  });

  test("tells the port as unknown when the definition has no places", () => {
    expect(scene({ running: false, locations: null }).join("\n")).toContain(
      "ポート             不明",
    );
  });

  test("tells a running update", () => {
    const text = scene({
      update: { state: "running", phase: "tools" },
    }).join("\n");

    expect(text).toContain(
      "更新               動いています（ツールと依存をインストールする）",
    );
  });

  test("lists only the log of a service that is not installed", () => {
    expect(
      scene({ installed: false, loaded: false, running: false }).slice(2),
    ).toEqual(["    ログ  ~/server.log"]);
  });

  test("leaves out the definition of a service that is neither installed nor loaded", () => {
    expect(
      scene({ installed: false, loaded: false, running: false }).join("\n"),
    ).not.toContain("定義");
  });
});
