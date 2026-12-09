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
 * - 最上位は、`hooks`(イベントの名前から、マッチャーのグループの並びへの対応)と、任意の `description`(文字列)だけ
 * - グループは、`matcher`(文字列、任意)と、1つ以上のハンドラを持つ `hooks` だけ
 * - ハンドラは、`type` が `command`、空でない `command`、任意の正の `timeout` だけ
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
    } else if (key === "description") {
      if (typeof content !== "string")
        issues.push(invalid(`${file}:description`));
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
  if (!isObject(events)) return [invalid(where)];
  return Object.entries(events).flatMap(([event, groups]) =>
    eventIssues(`${where}.${event}`, event, groups),
  );
}
