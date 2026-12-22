// 本物のアダプター(`src/server/infrastructure/gh/`)の、読む問い合わせの文を集める。

import { join } from "node:path";

import { queryOf as mergeChecksQuery } from "@/server/infrastructure/gh/gh-merge-checks";
import { queryOf as pullRequestStatesQuery } from "@/server/infrastructure/gh/gh-pull-request-states";
import { contentsQuery } from "@/server/infrastructure/gh/gh-workflow-files";

import { isReadDocument } from "./document";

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
 * 呼び名と文の組から、許可リストを作る。
 *
 * @param entries 呼び名と GraphQL の文書の組。
 * @returns 文書から呼び名を引く表。
 * @throws 読むだけでない文書があるとき。名前が `QUERY` で終わっていても、中身で断る。
 */
export function allowListOf(
  entries: readonly (readonly [name: string, document: string])[],
): ReadonlyMap<string, string> {
  return new Map(
    entries.map(([name, document]) => {
      if (!isReadDocument(document)) {
        throw new Error(`${name} is not a read document`);
      }
      return [document, name] as const;
    }),
  );
}

/**
 * アダプターが export する `*QUERY` の文と、数で作る文を集める。
 *
 * `*QUERY` の文は、自動で集まるので、流し忘れは報告の「送らなかった問い合わせ」に出る。
 * 数で作る文は、手で `GENERATORS` に足す。足していない文は、中継ぎが断る。
 * REST と gh のサブコマンドの読み出しには一覧がないので、流し忘れは、報告に出ない。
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
  const exported = allowListOf(
    modules.flatMap(([name, module]) =>
      Object.entries(module).flatMap(([key, value]) =>
        key.endsWith("QUERY") && typeof value === "string"
          ? [[`${name} ${key}`, value] as const]
          : [],
      ),
    ),
  );
  const generated = allowListOf(
    GENERATORS.flatMap(([name, generate]) =>
      Array.from(
        { length: MAX_ALIASES },
        (_, index) => [name, generate(index + 1)] as const,
      ),
    ),
  );
  const nameOf = (query: string) => exported.get(query) ?? generated.get(query);
  return {
    has: (query) => nameOf(query) !== undefined,
    nameOf,
    names: [...exported.values(), ...GENERATORS.map(([name]) => name)],
  };
}
