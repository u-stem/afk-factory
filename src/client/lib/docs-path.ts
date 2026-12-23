// `/docs` の下のパス。`/docsx` のような、名前の途中までが同じパスは含めない。
const DOCS_PATH = /^\/docs(?:\/|$)/;

/**
 * パスが、ドキュメントの画面(どのページでも)かを決める。
 *
 * @param pathname 比べるパス。問い合わせとハッシュは含めない。
 */
export function isDocsPath(pathname: string): boolean {
  return DOCS_PATH.test(pathname);
}

/**
 * ドキュメントへ移るリンクを押したとき、動かさないかを決める。
 *
 * 根(`/docs`)へ移ると、最初のページへ置き換わり、読んでいたページを失うため、すでにドキュメントにいるときは動かさない。
 * 別の画面へ移るのを待っているときは、動かして、その移動を取り消す(`staysOnStats` と同じ)。
 *
 * @param resolvedPath 開いている画面のパス。読み込みが済んでいなければ undefined。
 * @param targetPath 今の移る先のパス。移っていなければ、開いている画面と同じ。
 */
export function staysOnDocs(
  resolvedPath: string | undefined,
  targetPath: string,
): boolean {
  return (
    resolvedPath !== undefined &&
    isDocsPath(resolvedPath) &&
    isDocsPath(targetPath)
  );
}
