/**
 * 図を描く Web Worker を、決まったパスで配るルートを作る。
 *
 * 画面のファイルとは別に包む。Bun の HTML の取り込みは、動的な import を別のファイルに分けないので、
 * 画面の側から import すると、図のない画面でも、図を描く道具(圧縮後で約0.9MB)を読み込むためである。
 * 包むのは、最初に頼まれたときの1回だけで、後は同じものを返す。包めなければ 500 を返し、次に頼まれたときに包み直す。
 * 毎回確かめさせる(`Cache-Control: no-cache`)。中身が同じなら、`ETag` で 304 を返す。
 * ルートは、`"/*"` の全部受けより前に置く。
 *
 * @param entry Web Worker の入口のファイルの絶対パス。
 * @param development 開発モードか。真なら、頼まれるたびに包み直す。直したコードを、サーバーを起こし直さずに映すため。
 * @returns パスから、応答を返す関数への対応。
 */
export function createDiagramRoutes(entry: string, development: boolean) {
  let bundled: Promise<{
    readonly code: string;
    readonly etag: string;
  }> | null = null;
  const bundle = async () => {
    const { outputs } = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      minify: true,
    });
    const code = (
      await Promise.all(outputs.map((output) => output.text()))
    ).join("\n");
    return { code, etag: `"${Bun.hash(code).toString(36)}"` };
  };
  return {
    "/diagram-worker.js": async (request: Request): Promise<Response> => {
      if (development) bundled = null;
      bundled ??= bundle();
      try {
        const { code, etag } = await bundled;
        const headers = { "Cache-Control": "no-cache", ETag: etag };
        return request.headers.get("If-None-Match") === etag
          ? new Response(null, { status: 304, headers })
          : new Response(code, {
              headers: {
                ...headers,
                "Content-Type": "text/javascript; charset=utf-8",
              },
            });
      } catch (error) {
        bundled = null;
        console.error("Failed to bundle the diagram worker:", error);
        return new Response(null, { status: 500 });
      }
    },
  };
}
