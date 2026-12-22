// 本物のアダプター(`src/server/infrastructure/gh/`)の、読む問い合わせの文を集める。

import { join } from "node:path";

import { queryOf as mergeChecksQuery } from "@/server/infrastructure/gh/gh-merge-checks";
import { queryOf as pullRequestStatesQuery } from "@/server/infrastructure/gh/gh-pull-request-states";
import { contentsQuery } from "@/server/infrastructure/gh/gh-workflow-files";

const GH_DIR = join(import.meta.dir, "../../src/server/infrastructure/gh");

// 別名の数で文が変わる問い合わせの、許す数の上限。どのアダプターも、これより小さく区切る。
const MAX_ALIASES = 100;

const GENERATORS: readonly (readonly [string, (count: number) => string])[] = [
  ["gh-merge-checks queryOf", mergeChecksQuery],
  ["gh-pull-request-states queryOf", pullRequestStatesQuery],
  ["gh-workflow-files contentsQuery", contentsQuery],
];

/** 読む問い合わせの一覧。 */
export type ReadQueries = {
  /** 文が、読む問い合わせと完全に同じかを答える。 */
  readonly has: (query: string) => boolean;
  /** 文の呼び名。一覧にない文は undefined。 */
  readonly nameOf: (query: string) => string | undefined;
  /** すべての呼び名。 */
  readonly names: readonly string[];
};

/**
 * アダプターが export する `*QUERY` の文と、数で作る文を集める。
 *
 * 一覧を手で持たないので、アダプターに問い合わせを足すと、確かめていない読み出しとして報告に出る。
 */
export async function collectReadQueries(): Promise<ReadQueries> {
  const files = await Array.fromAsync(new Bun.Glob("*.ts").scan(GH_DIR));
  const modules = await Promise.all(
    files
      .filter((file) => !file.includes(".test."))
      .map(async (file): Promise<[string, Record<string, unknown>]> => [
        file.slice(0, -".ts".length),
        await import(join(GH_DIR, file)),
      ]),
  );
  const exported = new Map<string, string>();
  for (const [name, module] of modules) {
    for (const [key, value] of Object.entries(module)) {
      if (key.endsWith("QUERY") && typeof value === "string") {
        exported.set(value, `${name} ${key}`);
      }
    }
  }
  const generated = new Map<string, string>();
  for (const [name, generate] of GENERATORS) {
    for (let count = 1; count <= MAX_ALIASES; count += 1) {
      generated.set(generate(count), name);
    }
  }
  const nameOf = (query: string) => exported.get(query) ?? generated.get(query);
  return {
    has: (query) => nameOf(query) !== undefined,
    nameOf,
    names: [...exported.values(), ...GENERATORS.map(([name]) => name)],
  };
}
