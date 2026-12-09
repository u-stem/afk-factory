import { type ExtensionIssue, keyShape } from "@/server/domain/extension-issue";

// 取り違えやすい、よく使うイベントの名前。名前は、綴りがこのとおりのときだけ効く。
// 大文字と小文字、`-`、`_` だけ違うものは、黙って効かなくなるので、誤りにする。ほかの名前は、推測せず通す(版で増えるため)。
const COMMON_EVENTS = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SubagentStop",
  "SessionStart",
  "SessionEnd",
];

// `hooks/hooks.json` の最上位の `hooks` と、取り違えやすい書き方。
const HOOKS_FORMS: ReadonlySet<string> = new Set(["hooks", "hook"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(where: string): ExtensionIssue {
  return { file: where, problem: "invalid_shape" };
}

// 読むキーのほかのキー。読むキーと取り違えやすい書き方は、書き違いとして数える。
function unknownKey(
  where: string,
  key: string,
  known: string,
): ExtensionIssue[] {
  return [
    {
      file: `${where}.${key}`,
      problem:
        keyShape(key) === keyShape(known) ? "misspelled_name" : "invalid_shape",
    },
  ];
}

// ハンドラを1つ確かめる。渡せるのは、コマンドだけである。
// `prompt` と `agent` と `http` は、モデルの利用を使うか、渡していない機能を要るので、誤りにする。
// `async` は、結果を待たずに進むので、止める守りのフックを、黙って効かなくするため、読まないキーとして誤りにする。
function handlerIssues(where: string, handler: unknown): ExtensionIssue[] {
  if (!isObject(handler)) return [invalid(where)];
  if (handler.type !== "command") return [invalid(`${where}.type`)];
  const issues: ExtensionIssue[] = [];
  for (const [key, value] of Object.entries(handler)) {
    if (key === "type") continue;
    if (key === "command") {
      if (typeof value !== "string" || value.trim() === "") {
        issues.push(invalid(`${where}.command`));
      }
    } else if (key === "timeout") {
      if (typeof value !== "number" || !(value > 0)) {
        issues.push(invalid(`${where}.timeout`));
      }
    } else if (key === "statusMessage") {
      // 表示の文字列。動きは変えない。
      if (typeof value !== "string")
        issues.push(invalid(`${where}.statusMessage`));
    } else if (key === "if") {
      // フックが動く条件を狭める文字列。空では、条件にならない。
      if (typeof value !== "string" || value.trim() === "") {
        issues.push(invalid(`${where}.if`));
      }
    } else {
      issues.push(invalid(`${where}.${key}`));
    }
  }
  if (!("command" in handler)) issues.push(invalid(`${where}.command`));
  return issues;
}

// 1つのイベントの下の、マッチャーのグループを1つ確かめる。
function groupIssues(where: string, group: unknown): ExtensionIssue[] {
  if (!isObject(group)) return [invalid(where)];
  const issues: ExtensionIssue[] = [];
  for (const [key, value] of Object.entries(group)) {
    if (key === "matcher") {
      if (typeof value !== "string") issues.push(invalid(`${where}.matcher`));
    } else if (key === "hooks") {
      issues.push(...handlersIssues(`${where}.hooks`, value));
    } else {
      issues.push(...unknownKey(where, key, "hooks"));
    }
  }
  if (!("hooks" in group)) issues.push(invalid(`${where}.hooks`));
  return issues;
}

function handlersIssues(where: string, handlers: unknown): ExtensionIssue[] {
  if (!Array.isArray(handlers) || handlers.length === 0) {
    return [invalid(where)];
  }
  return handlers.flatMap((handler: unknown, index) =>
    handlerIssues(`${where}[${index}]`, handler),
  );
}

// イベントを1つ確かめる。名前は、どんな文字列でも通す。ただし、よく使う名前の綴り違いは、誤りにする。
function eventIssues(where: string, event: string, groups: unknown) {
  const issues: ExtensionIssue[] = [];
  if (event === "") issues.push(invalid(where));
  const common = COMMON_EVENTS.find(
    (name) => keyShape(name) === keyShape(event),
  );
  if (common !== undefined && common !== event) {
    issues.push({ file: where, problem: "misspelled_name" });
  }
  if (!Array.isArray(groups) || groups.length === 0) {
    return [...issues, invalid(where)];
  }
  return [
    ...issues,
    ...groups.flatMap((group: unknown, index) =>
      groupIssues(`${where}[${index}]`, group),
    ),
  ];
}

/**
 * フックの定義(`hooks/hooks.json`)の形を確かめる。
 *
 * エージェントは、形の合わないフックを、黙って効かなくする。守りのフックが、書き違いで消えないよう、渡す前に確かめる。
 * - 最上位は、`hooks`(イベントの名前から、マッチャーのグループの並びへの対応)だけ。イベントは1つ以上
 *   - `description` は、リポジトリの文書にも依存の文書にも書かれていないので、読まないキーとして誤りにする
 * - グループは、`matcher`(文字列、任意)と、1つ以上のハンドラを持つ `hooks` だけ
 * - ハンドラは、`type` が `command`、空でない `command`、任意の正の `timeout`、任意の文字列の `statusMessage`、任意の空でない文字列の `if` だけ
 *   - `command` のほかの種類は、モデルの利用を使うか、渡していない機能を要るので、渡さない
 * - 読まないキーは、書き違いが効かなくなるのを防ぐため、誤りにする
 * - イベントの名前は、どんな名前でも通す。ただし、よく使う名前の、大文字と小文字、`-`、`_` だけ違う綴りは、誤りにする
 *
 * @param file 誤りの場所に使う、ファイルのパス。
 * @param value 読んだ JSON の値。
 * @returns 見つかったすべての誤りの場所。ファイルの中の順で、場所は `<file>:<キーの道筋>` の形。なければ空。
 */
export function hooksConfigIssues(
  file: string,
  value: unknown,
): ExtensionIssue[] {
  if (!isObject(value)) return [invalid(file)];
  const issues: ExtensionIssue[] = [];
  for (const [key, content] of Object.entries(value)) {
    if (key === "hooks") {
      issues.push(...eventsIssues(`${file}:hooks`, content));
    } else if (HOOKS_FORMS.has(keyShape(key))) {
      issues.push({ file: `${file}:${key}`, problem: "misspelled_name" });
    } else {
      issues.push(invalid(`${file}:${key}`));
    }
  }
  if (!("hooks" in value)) issues.push(invalid(`${file}:hooks`));
  return issues;
}

function eventsIssues(where: string, events: unknown): ExtensionIssue[] {
  // イベントがないと、渡したことになるのに、何も動かない。
  if (!isObject(events) || Object.keys(events).length === 0) {
    return [invalid(where)];
  }
  return Object.entries(events).flatMap(([event, groups]) =>
    eventIssues(`${where}.${event}`, event, groups),
  );
}

// 検証済みの定義の、コマンドを1つずつ、場所と一緒に渡す。形の合わないところは、飛ばす。
function forEachCommand(
  file: string,
  value: unknown,
  visit: (where: string, command: string) => void,
): void {
  const events = isObject(value) ? value.hooks : undefined;
  for (const [event, groups] of Object.entries(
    isObject(events) ? events : {},
  )) {
    for (const [groupIndex, group] of (Array.isArray(groups)
      ? groups
      : []
    ).entries()) {
      const handlers = isObject(group) ? group.hooks : undefined;
      for (const [index, handler] of (Array.isArray(handlers)
        ? handlers
        : []
      ).entries()) {
        const command = isObject(handler) ? handler.command : undefined;
        if (typeof command === "string") {
          visit(
            `${file}:hooks.${event}[${groupIndex}].hooks[${index}].command`,
            command,
          );
        }
      }
    }
  }
}

// `${CLAUDE_PLUGIN_ROOT}/hooks/<パス>`。この形だけを、スクリプトの指し方とする。
// 引用符で包まれていれば、閉じる引用符まで(空白を含められる)。そうでなければ、空白やシェルの記号の手前まで。
const SCRIPT_REFERENCE =
  /(["'])\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/(.*?)\1|\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/([^\s"'`;|&<>()$\\]*)/g;

/**
 * フックのコマンドが指す、`hooks/` の下のスクリプトのパスを、すべて取り出す。
 *
 * `${CLAUDE_PLUGIN_ROOT}/hooks/<パス>` の形だけを拾う。ほかの場所を指すものと、`CLAUDE_PLUGIN_ROOT` を含まないコマンドは、拾わない。
 *
 * @param command フックのコマンドの文字列。
 * @returns `hooks/` からの相対パス。空文字は、フォルダを指す参照。
 */
export function hookScriptReferences(command: string): string[] {
  return Array.from(
    command.matchAll(SCRIPT_REFERENCE),
    // 引用符で包んだ形か、そうでない形の、どちらか一方だけが、グループに入る。入らなかったほうは undefined で、空に連なる。
    (match) => match.slice(2).join(""),
  );
}

/**
 * フックのコマンドが指すスクリプトが、拡張リポジトリの `hooks/` に、通常のファイルとしてあるかを確かめる。
 *
 * ないスクリプトを呼ぶフックは、シェルが 126 か 127 で終わるだけで、ツールの呼び出しを止めない。守りのフックが、黙って効かなくなる。
 * 実行ビットは、確かめない。`sh "${CLAUDE_PLUGIN_ROOT}/hooks/x.sh"` のように、実行ビットなしで呼べるため。
 * `hooks/` の外へ出るパス(`..` を含むもの)も、誤りにする。
 * `CLAUDE_PLUGIN_ROOT` を含むのに、`${CLAUDE_PLUGIN_ROOT}/hooks/<パス>` の形で取り出せない参照があるコマンドも、誤りにする。
 *
 * @param file 誤りの場所に使う、ファイルのパス。
 * @param value 形を確かめた後の、JSON の値。
 * @param isFile リポジトリ直下からのパスに、通常のファイルがあるか。
 * @returns 誤りの場所。場所は、そのハンドラの `command`。
 */
export function hookScriptIssues(
  file: string,
  value: unknown,
  isFile: (path: string) => boolean,
): ExtensionIssue[] {
  const issues: ExtensionIssue[] = [];
  forEachCommand(file, value, (where, command) => {
    const references = hookScriptReferences(command);
    // `CLAUDE_PLUGIN_ROOT` が出てくる数と、取り出せた参照の数が合わなければ、取り出せない書き方がある。
    // 例: `"${CLAUDE_PLUGIN_ROOT}"/hooks/x`、`${CLAUDE_PLUGIN_ROOT}//hooks/x`、`cd ${CLAUDE_PLUGIN_ROOT} && ./x`、変数に入れてからの参照。
    // 確かめられないスクリプトは、ないものと同じに扱う。
    if (command.split("CLAUDE_PLUGIN_ROOT").length - 1 !== references.length) {
      issues.push({ file: where, problem: "missing_hook_script" });
    }
    for (const reference of references) {
      // `.` と空の区間は、同じ場所なので外す。`..` は、外へ出るので、誤りにする。
      const segments = reference
        .split("/")
        .filter((segment) => segment !== "" && segment !== ".");
      const path = ["hooks", ...segments].join("/");
      const inside = !segments.includes("..");
      if (!inside || !isFile(path)) {
        issues.push({ file: where, problem: "missing_hook_script" });
      }
    }
  });
  return issues;
}
