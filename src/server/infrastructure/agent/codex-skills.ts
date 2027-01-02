import { readFileSync } from "node:fs";
import { join } from "node:path";

import { toSingleLine } from "@/server/domain/untrusted-text";
import { readSkillHead } from "@/server/infrastructure/agent/skill-head";

/** codex に知らせる skill。 */
export type CodexSkill = {
  readonly name: string;
  /** いつ使うか。1行にしてある。読み取れなければ空。 */
  readonly description: string;
  /** `SKILL.md` の絶対パス。 */
  readonly path: string;
};

// 1つの説明に使う長さの上限。一覧は、どの起動の指示にも載る。
const MAX_DESCRIPTION_LENGTH = 1024;

/**
 * 拡張が書いた skill を、codex に知らせる形で読む。
 *
 * codex は、Claude Code の plugin の skill を読まない。名前と説明とパスを指示に載せ、要るときに、シェルで読ませる。
 * エージェントが自分で呼べない skill(`disable-model-invocation`)は、知らせない。claude のときと同じである。
 * フックを持つ skill があるかは、ここでは見ない。実行を始める前に、`codexGapsOf` が断る。
 *
 * @param extensionDir 拡張を書いたフォルダ(`<runDir>/ext`)の絶対パス。
 * @param names 書いた skill の名前(`ExpectedInit.skills`)。
 * @returns skill。渡された名前の順。
 * @throws `SKILL.md` を読めなければ。
 */
export function readCodexSkills(
  extensionDir: string,
  names: readonly string[],
): readonly CodexSkill[] {
  return names.flatMap((name) => {
    const path = join(extensionDir, "plugin", "skills", name, "SKILL.md");
    const { purpose, personOnly } = readSkillHead(readFileSync(path, "utf8"));
    if (personOnly) return [];
    return [
      {
        name,
        description: toSingleLine(
          purpose.replaceAll(/\s+/g, " "),
          MAX_DESCRIPTION_LENGTH,
        ),
        path,
      },
    ];
  });
}
