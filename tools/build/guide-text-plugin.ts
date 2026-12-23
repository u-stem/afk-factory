import type { BunPlugin } from "bun";

/**
 * 画面の包み(`bunfig.toml` の `[serve.static] plugins`)で、ガイドの Markdown を、書いたとおりの文字列として読むプラグイン。
 *
 * `src/client/features/docs/lib/doc-pages.ts` は、`with { type: "text" }` で文字列として読む。
 * Bun の開発用のバンドラーは、ファイルを直した後の作り直しで、この指定を忘れ、HTML に替えてしまう。
 * 文書を直すたびに画面が落ちるので、読み方をここで決める。
 *
 * 見直す時期: Bun の版を上げたとき。
 * 確認方法: `bunfig.toml` からこのプラグインを外し、`bun preview` を動かしたまま `docs/guide/overview.md` を直して、`/docs/overview` が開けるかを見る。
 */
const plugin: BunPlugin = {
  name: "guide-text",
  setup(build) {
    build.onLoad({ filter: /\/docs\/guide\/[^/]+\.md$/ }, async ({ path }) => ({
      contents: `export default ${JSON.stringify(await Bun.file(path).text())};`,
      loader: "js",
    }));
  },
};

export default plugin;
