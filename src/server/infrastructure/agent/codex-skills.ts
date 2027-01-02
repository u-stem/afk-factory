import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { toSingleLine } from "@/server/domain/untrusted-text";

/** codex に知らせる skill。 */
export type CodexSkill = {
  readonly name: string;
  /** いつ使うか。1行にしてある。書いていなければ空。 */
  readonly description: string;
  /** `SKILL.md` の絶対パス。 */
  readonly path: string;
};

// 1つの説明に使う長さの上限。一覧は、どの起動の指示にも載る。
const MAX_DESCRIPTION_LENGTH = 1024;

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---/;

const headSchema = z.object({
  description: z.string().catch(""),
  "disable-model-invocation": z.boolean().catch(false),
  hooks: z.unknown().optional(),
});

function readHead(text: string): z.infer<typeof headSchema> {
  return headSchema.parse(Bun.YAML.parse(HEAD.exec(text)?.[1] ?? "") ?? {});
}

/**
 * 拡張が書いた skill を、codex に知らせる形で読む。
 *
 * codex は、Claude Code の plugin の skill を読まない。名前と説明とパスを指示に載せ、要るときに、シェルで読ませる。
 * エージェントが自分で呼べない skill(`disable-model-invocation`)は、知らせない。claude のときと同じである。
 *
 * @param extensionDir 拡張を書いたフォルダ(`<runDir>/ext`)の絶対パス。
 * @param names 書いた skill の名前(`ExpectedInit.skills`)。
 * @returns skill。渡された名前の順。
 * @throws `SKILL.md` を読めないか、フックを持てば。フックは codex では動かないので、黙って飛ばさない。
 */
export function readCodexSkills(
  extensionDir: string,
  names: readonly string[],
): readonly CodexSkill[] {
  return names.flatMap((name) => {
    const path = join(extensionDir, "plugin", "skills", name, "SKILL.md");
    const head = readHead(readFileSync(path, "utf8"));
    if (head.hooks !== undefined) {
      throw new Error(`codex cannot run the hooks of the skill ${name}`);
    }
    if (head["disable-model-invocation"]) return [];
    return [
      {
        name,
        description: toSingleLine(
          head.description.trim().replaceAll(/\s+/g, " "),
          MAX_DESCRIPTION_LENGTH,
        ),
        path,
      },
    ];
  });
}
