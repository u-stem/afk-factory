// 画面のコードと見なす拡張子。どのリポジトリにも当てはまるように、パスの場所ではなく拡張子で見分ける。
// コンポーネント(JSX、単一ファイルの部品)、スタイル、マークアップとテンプレートである。
// `.ts` や `.js` は、画面のフックか、サーバーのコードかを見分けられないので、含めない。
const UI_CODE_FILE =
  /\.(?:tsx|jsx|vue|svelte|astro|css|scss|sass|less|styl|html?|ejs|hbs|handlebars|njk|erb|twig|liquid|razor|cshtml|xib|storyboard)$/i;

// テストのファイル。部品のテストだけを変えても、画面は変わらないので、画面のコードと見なさない。
const TEST_FILE = /\.(?:test|spec|e2e)\./i;

/**
 * 画面のコードの拡張子を持つファイルか答える。テストのファイルも、拡張子だけで決める。
 *
 * @param path ファイルのパス。
 */
export function hasUiCodeExtension(path: string): boolean {
  return UI_CODE_FILE.test(path);
}

/**
 * 変わったファイルに、画面のコードがあるかを返す。
 *
 * 画面のコードは、拡張子で見分ける(コンポーネント、スタイル、マークアップとテンプレート)。
 * テストのファイル(`.test.`、`.spec.`、`.e2e.` のどれかを含むもの)は、画面のコードと見なさない。
 * 見分けは目安である。`.ts` だけで画面を書くリポジトリの変更は、画面のコードと見なさない。
 *
 * @param files 変わったファイルのパス。
 */
export function touchesUiCode(files: readonly string[]): boolean {
  return files.some(
    (file) => hasUiCodeExtension(file) && !TEST_FILE.test(file),
  );
}
