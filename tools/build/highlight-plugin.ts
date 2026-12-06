import { join } from "node:path";

import type { BunPlugin } from "bun";

// `lowlight` の差し替え先。
const YAML_ONLY = join(import.meta.dir, "lowlight-yaml.ts");

// 差し替えるのは、差分の部品の色分け(`@git-diff-view/lowlight`)が読む `lowlight` だけ。
const HIGHLIGHTER_DIR = "/node_modules/@git-diff-view/lowlight/";

/**
 * `lowlight` を読むモジュールが差分の部品の色分けなら、YAML だけの lowlight へ差し替える先を返す。
 *
 * @param importer `lowlight` を読むモジュールの絶対パス。
 * @returns 差し替え先の絶対パス。ほかのモジュールなら undefined(そのまま解決させる)。
 */
export function yamlOnlyLowlight(importer: string): string | undefined {
  return importer.includes(HIGHLIGHTER_DIR) ? YAML_ONLY : undefined;
}

/**
 * 画面の包み(`bunfig.toml` の `[serve.static] plugins`)で、差分の色分けを YAML だけにするプラグイン。
 *
 * 差し替え先の `lowlight-yaml.ts` は、`lowlight` を読むが、読むのは差分の部品ではないので、もう一度は差し替えない。
 */
const plugin: BunPlugin = {
  name: "lowlight-yaml-only",
  setup(build) {
    build.onResolve({ filter: /^lowlight$/ }, (args) => {
      const path = yamlOnlyLowlight(args.importer);
      return path === undefined ? undefined : { path };
    });
  },
};

export default plugin;
