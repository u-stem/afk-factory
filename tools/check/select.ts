import { CONFIG_PATH } from "@/server/domain/config-rules";

/** 流す検査。`.afktory/config.json` の `checks` の1つから、使う欄だけを取ったもの。 */
export type Check = {
  readonly name: string;
  /** シェルで流すコマンド。 */
  readonly run: string;
};

// `bun run check` が流さない検査の名前。
// test は、長くかかり、マシン全体で順番を待つので、別に流す。
// betterleaks は、コミットのフックが流す(lefthook.yml)。
const EXCLUDED_NAMES = ["test", "betterleaks"] as const;

/**
 * ファクトリーの検査から、`bun run check` が流すものを選ぶ。
 *
 * 外すものを名前で決めるので、設定に足した検査は、何もしなくても流れる。
 * 外す名前が設定にないときは、名前が変わって重い検査が混ざったおそれがあるので、投げる。
 *
 * @param checks `.afktory/config.json` の `checks`。
 * @returns 流す検査。設定の順に並ぶ。
 */
export function selectChecks<T extends Check>(checks: readonly T[]): T[] {
  const names = new Set(checks.map((check) => check.name));
  const missing = EXCLUDED_NAMES.filter((name) => !names.has(name));
  if (missing.length > 0) {
    throw new Error(
      `${CONFIG_PATH} has no check named ${missing.join(", ")}. Update EXCLUDED_NAMES in tools/check/select.ts.`,
    );
  }
  const excluded = new Set<string>(EXCLUDED_NAMES);
  return checks.filter((check) => !excluded.has(check.name));
}
