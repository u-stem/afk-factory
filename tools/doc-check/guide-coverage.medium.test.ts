import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { COMMANDS } from "@/cli/commands/index";
import {
  DOC_CHAPTERS,
  findDocPage,
} from "@/client/features/docs/lib/doc-pages";
import { mcpClientEntries } from "@/client/features/settings/lib/mcp-clients";
import { LIST_TAB_LABELS } from "@/client/lib/list-tabs";
import type { FactorySettings } from "@/server/domain/factory-settings";
import {
  ADDABLE_KINDS,
  KIND_LABELS,
  STATUS_LABELS,
} from "@/shared/work-item-labels";

import { inlineCodes } from "./references";

// 画面の「ドキュメント」のページが、今の仕様と食い違っていないかと、足した機能を書き忘れていないかを確かめる。
// 決まりと限界は docs/ui/docs.md の「更新漏れを防ぐ」にある。
//
// 落ちたときは、テストを緩めず、ページを今の仕様に直す。
// 設定かコマンドを足して落ちたときは、下の `SETTING_PLACES` か `COMMAND_PLACES` に、書く場所を1行足す。

/** 機能を、どこに書くか。 */
type Place =
  /** 画面に出ているページ。`mention` の文字が、そのページにあることを確かめる。 */
  | { readonly page: string; readonly mention: string }
  /** これから書くページ。ページが画面に出たら、`written` に替える。 */
  | { readonly planned: string }
  /** 細かいので、`docs/reference/` だけに書く。 */
  | "reference";

function written(page: string, mention: string): Place {
  return { page, mention };
}

function planned(page: string): Place {
  return { planned: page };
}

// 設定の項目。足すと、型の検査が、ここに足すまで落ちる。
const SETTING_PLACES: Record<keyof FactorySettings, Place> = {
  autoRun: written("overview", "自動進行"),
  keepAwake: planned("auto-run"),
  timeLimitMinutes: planned("auto-run"),
  budgetUsd: planned("auto-run"),
  usageThresholdPercent: planned("auto-run"),
  weeklyUsageThresholdPercent: planned("auto-run"),
  reviewBacklogLimit: planned("auto-run"),
  parallelRuns: planned("auto-run"),
  parallelWrites: planned("auto-run"),
  agentModel: planned("auto-run"),
  planModel: planned("auto-run"),
  reviewModel: planned("auto-run"),
  textModel: planned("auto-run"),
  readinessModel: planned("auto-run"),
  agentEffort: planned("auto-run"),
  issueIntake: planned("issues"),
  issueLabelPrefix: planned("issues"),
  pullRequestReview: planned("pull-requests"),
  pullRequestReviewPosting: planned("pull-requests"),
  reviewDraft: planned("pull-requests"),
  reviewFindingFix: planned("pull-requests"),
  prePrReview: planned("pull-requests"),
  commitSignature: planned("pull-requests"),
  mergedAudit: "reference",
  auditItemDestination: "reference",
  autoUpdate: planned("upgrading"),
};

// `afkctl` のコマンド。足すと、下のテストが、ここに足すまで落ちる。
const COMMAND_PLACES: Readonly<Record<string, Place>> = {
  list: written("cli", "afkctl list"),
  show: written("cli", "afkctl show"),
  wait: written("cli", "afkctl wait"),
  open: written("cli", "afkctl open"),
  add: written("cli", "afkctl add"),
  check: written("cli", "afkctl check"),
  hold: written("cli", "afkctl hold"),
  release: written("cli", "release"),
  pause: written("cli", "afkctl pause"),
  resume: written("cli", "resume"),
  cancel: written("cli", "afkctl cancel"),
  uncancel: written("cli", "uncancel"),
  retry: written("cli", "afkctl retry"),
  continue: written("cli", "afkctl continue"),
  status: written("cli", "afkctl status"),
  auto: written("cli", "afkctl auto on"),
  setup: written("cli", "afkctl setup"),
  service: written("cli", "afkctl service status"),
  completion: written("cli", "afkctl completion"),
  version: written("cli", "afkctl version"),
  update: planned("upgrading"),
  intake: planned("issues"),
  "request-changes": planned("pull-requests"),
  "resolve-conflict": planned("pull-requests"),
  products: "reference",
  edit: "reference",
  move: "reference",
  "withdraw-change-request": "reference",
  "close-and-retry": "reference",
  "close-and-cancel": "reference",
  confirm: "reference",
  "post-review": "reference",
  "request-rereview": "reference",
  "request-audit": "reference",
  "complete-no-change": "reference",
  "mark-issue-seen": "reference",
  delete: "reference",
  restore: "reference",
  metrics: "reference",
  failures: "reference",
  audits: "reference",
  history: "reference",
};

const ROOT = join(import.meta.dir, "..", "..");

const pages = DOC_CHAPTERS.flatMap((chapter) => chapter.pages);

function bodyOf(slug: string): string {
  return findDocPage(slug)?.body ?? "";
}

// 見出しの下の、最初の表の、1列目。
function firstColumn(slug: string, heading: string): string[] {
  const section = bodyOf(slug).split(`## ${heading}\n`)[1] ?? "";
  const lines = section.split("\n");
  const start = lines.findIndex((line) => line.startsWith("|"));
  const rows = lines.slice(start);
  const end = rows.findIndex((line) => !line.startsWith("|"));
  // 先頭の2行は、列の名前と区切りである。
  return rows
    .slice(2, end === -1 ? undefined : end)
    .map((row) => row.split("|")[1]?.trim() ?? "");
}

describe("the tables of the guide pages", () => {
  // 終わった状態は、タブの表の「終了」が説明する。
  test("explain every state of a work item", () => {
    const { done: _done, canceled: _canceled, ...open } = STATUS_LABELS;

    expect(firstColumn("work-items", "状態の意味").toSorted()).toEqual(
      [...new Set(Object.values(open))].toSorted(),
    );
  });

  test("explain every tab of the list, in the order of the screen", () => {
    expect(firstColumn("work-items", "どこから見ればよいか")).toEqual(
      Object.values(LIST_TAB_LABELS),
    );
  });

  test("explain every kind of work, in the order of the screen", () => {
    expect(firstColumn("overview", "何を頼めるか")).toEqual(
      ADDABLE_KINDS.map((kind) => KIND_LABELS[kind]),
    );
  });

  test("name every agent that the settings screen can register", () => {
    const names = mcpClientEntries("http://127.0.0.1/mcp", "").map(
      (client) => client.label,
    );

    expect(bodyOf("mcp")).toContain(names.join("、"));
  });
});

// 画面と、画面が使う言葉のコード。コメントは除く。消えたボタンの名前が、コメントにだけ残ることがあるため。
const screenCode = (
  await Promise.all(
    ["src/client/**/*.{ts,tsx}", "src/shared/**/*.ts"]
      .flatMap((pattern) =>
        Array.from(new Bun.Glob(pattern).scanSync({ cwd: ROOT })),
      )
      .filter((file) => !/\.test(?:-support)?\./.test(file))
      .map((file) => Bun.file(join(ROOT, file)).text()),
  )
)
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

describe.each(pages.map((page) => [page.slug, page] as const))(
  "the guide page %s",
  (_slug, page) => {
    test("quotes only words that the screen shows", () => {
      const gone = Array.from(page.body.matchAll(/「([^」]+)」/g))
        .map((match) => match[1] ?? "")
        .filter((words) => !screenCode.includes(words));

      expect(gone).toEqual([]);
    });

    test("names only commands and options that afkctl has", () => {
      const lines = [
        ...inlineCodes(page.body),
        ...Array.from(
          page.body.matchAll(/^\s*(?:eval "\$\()?(afkctl .+)$/gm),
        ).map((match) => match[1] ?? ""),
      ].filter((code) => code.startsWith("afkctl "));
      const unknown = lines.filter((line) => {
        const [, name = "", ...rest] = line.split(/\s+/);
        if (name === "help") return false;
        const command = COMMANDS.find((entry) => entry.name === name);
        if (command === undefined) return true;
        return rest
          .filter((word) => word.startsWith("--"))
          .some((word) => !Object.hasOwn(command.options, word.slice(2)));
      });

      expect(unknown).toEqual([]);
    });

    // コマンドを添えずに書いたオプション(`--hold`)は、どれかのコマンドが持てばよい。
    test("names only options that some command has", () => {
      const known = new Set([
        "--help",
        ...COMMANDS.flatMap((command) =>
          Object.keys(command.options).map((name) => `--${name}`),
        ),
      ]);
      const unknown = inlineCodes(page.body).filter(
        (code) => code.startsWith("--") && !known.has(code),
      );

      expect(unknown).toEqual([]);
    });
  },
);

const places: readonly (readonly [string, Place])[] = [
  ...Object.entries(SETTING_PLACES),
  ...Object.entries(COMMAND_PLACES),
];

describe("the places of the features", () => {
  test("cover every command of afkctl", () => {
    expect(Object.keys(COMMAND_PLACES).toSorted()).toEqual(
      COMMANDS.map((command) => command.name).toSorted(),
    );
  });

  test("point to pages that mention the feature", () => {
    const missing = places.filter(
      ([, place]) =>
        typeof place === "object" &&
        "page" in place &&
        !bodyOf(place.page).includes(place.mention),
    );

    expect(missing).toEqual([]);
  });

  // 予定のページを出したら、予定のままの機能を、書いたことにする(`written`)か、`reference` にするかを決める。
  test("plan only pages that are not on the screen yet", () => {
    const published = places.filter(
      ([, place]) =>
        typeof place === "object" &&
        "planned" in place &&
        findDocPage(place.planned) !== undefined,
    );

    expect(published).toEqual([]);
  });
});
