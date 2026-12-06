/**
 * `@git-diff-view/lowlight` が `lowlight` から読む名前を、YAML の言語だけで用意する。
 *
 * そのままだと、highlight.js の全言語(`all`)を包みに入れるため、包みが大きくなる。
 * 差分に色を付けるのは CI のファイル(YAML)だけなので、YAML だけを入れる。差し替えは highlight-plugin.ts が行う。
 */
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";

export { createLowlight };

/** `@git-diff-view/lowlight` が登録する言語の表。YAML だけを持つ。 */
export const all = { yaml };
