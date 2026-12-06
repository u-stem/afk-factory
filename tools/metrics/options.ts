import { parseArgs } from "node:util";

/** `bun run metrics` の引数。省いたものは undefined。 */
export type MetricsOptions = {
  readonly since: string | undefined;
  readonly until: string | undefined;
  readonly url: string | undefined;
};

/**
 * `bun run metrics` の引数を読む。
 *
 * @param args コマンドの引数(`Bun.argv.slice(2)`)。
 * @returns 読んだ引数。日付の形は確かめない(サーバーの API が確かめる)。
 * @throws 知らない引数か、値のない引数があれば、`parseArgs` の `Error`。
 */
export function parseMetricsArgs(args: readonly string[]): MetricsOptions {
  const { values } = parseArgs({
    args: [...args],
    options: {
      since: { type: "string" },
      until: { type: "string" },
      url: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });
  return { since: values.since, until: values.until, url: values.url };
}
