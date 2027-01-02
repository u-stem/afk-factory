import { z } from "zod";

import {
  foldText,
  splitFrontmatter,
} from "@/server/infrastructure/agent/frontmatter-normalise";

/** skill のファイルから読んだ、Codex に渡せるかと、いつ使うか。 */
export type SkillHead = {
  /** いつ使うか。`description` に `when_to_use` をつないだもの。`description` がなければ、本文の最初の段落。どれもなければ空。 */
  readonly purpose: string;
  /** エージェントが自分で呼べないか(`disable-model-invocation`)。 */
  readonly personOnly: boolean;
  /** 道具の呼び出しの外で動くフックを持つか。 */
  readonly hooks: boolean;
};

const text = z.string().catch("");

const headSchema = z.object({
  description: text,
  when_to_use: text,
  "disable-model-invocation": z
    .union([z.boolean(), z.literal("true").transform(() => true)])
    .catch(false),
});

// 行の頭の `キー: 値`。
const KEY_LINE = /^(["']?)([\w-]+)\1[ \t]*:[ \t]*(.*)$/;

// 字下げのあるものも含めた、`hooks` のキー。
const HOOKS_LINE = /^[ \t]*(["']?)hooks\1[ \t]*:/m;

// 読んだ frontmatter が、ふつうの表か。並びや文字列なら、キーがない。
function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// frontmatter のキーと値。YAML として読めなければ、行ごとに、値を文字列のまま読む。
// Claude Code も、読めない frontmatter を、値を引用符で包んで読み直すため。`description: Use when: asked` のような書き方で、そうなる。
function readKeys(block: string): {
  readonly keys: Record<string, unknown>;
  readonly hooks: boolean;
} {
  try {
    const parsed: unknown = Bun.YAML.parse(block);
    const keys = isMapping(parsed) ? parsed : {};
    return { keys, hooks: Object.hasOwn(keys, "hooks") };
  } catch {
    const lines = block.split("\n").flatMap((line) => {
      const [, , key, value] = KEY_LINE.exec(line) ?? [];
      return key === undefined ? [] : [[key, value] as const];
    });
    return { keys: Object.fromEntries(lines), hooks: HOOKS_LINE.test(block) };
  }
}

// 本文の最初の段落。見出しの行は除く。
function firstParagraph(body: string): string {
  return (
    body
      .replaceAll(/^#{1,6}[ \t].*$/gm, "")
      .split(/\n[ \t]*\n/)
      .map((part) => part.trim())
      .find((part) => part !== "") ?? ""
  );
}

/**
 * 信頼する skill の `SKILL.md` を、Claude Code と同じ見つけ方で読む。
 *
 * 信頼しないリポジトリの skill には、`normaliseFrontmatter` が作り直した後のものを渡す。
 * frontmatter が閉じていないか、なければ、全体を本文とみなす。
 *
 * @param content ファイルの中身。
 */
export function readSkillHead(content: string): SkillHead {
  const folded = foldText(content);
  const parts = splitFrontmatter(folded);
  const body = parts.ok ? parts.body : folded;
  const { keys, hooks } = readKeys((parts.ok ? parts.block : null) ?? "");
  const head = headSchema.parse(keys);
  const described = head.description.trim();
  return {
    purpose: [
      described === "" ? firstParagraph(body) : described,
      head.when_to_use.trim(),
    ]
      .filter((part) => part !== "")
      .join(" "),
    personOnly: head["disable-model-invocation"],
    hooks,
  };
}
