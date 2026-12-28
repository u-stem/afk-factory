import { readdirSync } from "node:fs";

// 色の指定がないか、知らない色のとき。
const DEFAULT_ACCENT = "blue";

const transpiler = new Bun.Transpiler({ loader: "ts" });

/**
 * サービスワーカー、manifest、アイコンを、決まったパスで配るルートを作る。
 *
 * どれも、ページが指す URL を変えないため、ハッシュを付けない。
 * 毎回確かめさせる(`Cache-Control: no-cache`)。サービスワーカーを更新したときに、古いものが残らないため。
 * サービスワーカーは TypeScript で書いてあるので、返すたびに型を外す。
 * アイコンと manifest は、`?accent=<色>` で、画面のアクセント色に合わせたものを返す。
 * ルートは、`"/*"` の全部受けより前に置く。後ろに置くと、`index.html` が返る。
 *
 * @param dir ファイルの置き場(末尾が `/` の URL)。アイコンは、その中の `icons/<色>/` に、色ごとに同じ名前で置く。
 * @returns パスから、応答を返す関数への対応。
 */
export function createPwaRoutes(dir: URL) {
  // 置いてあるフォルダの名前とだけ比べるので、置き場の外は指せない。
  const accents = readdirSync(new URL("icons/", dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);
  const accentOf = (request: Request) => {
    const asked = new URL(request.url).searchParams.get("accent");
    return accents.find((accent) => accent === asked) ?? DEFAULT_ACCENT;
  };
  const textOf = (file: string) => Bun.file(new URL(file, dir)).text();
  const answer = (body: BodyInit, type: string) =>
    new Response(body, {
      headers: { "Content-Type": type, "Cache-Control": "no-cache" },
    });
  const icon = (file: string) => async (request: Request) =>
    answer(
      Bun.file(new URL(`icons/${accentOf(request)}/${file}`, dir)),
      "image/png",
    );
  return {
    "/sw.js": async (_request: Request) =>
      answer(
        await transpiler.transform(await textOf("sw.ts")),
        "text/javascript; charset=utf-8",
      ),
    "/manifest.webmanifest": async (request: Request) => {
      const manifest = await textOf("manifest.webmanifest");
      // 中のアイコンのパスにも、頼まれた色を付ける。付けないと、いつも既定の色になる。
      return answer(
        manifest.replaceAll('.png"', `.png?accent=${accentOf(request)}"`),
        "application/manifest+json",
      );
    },
    "/apple-touch-icon.png": icon("apple-touch-icon.png"),
    "/icon-192.png": icon("icon-192.png"),
    "/icon-512.png": icon("icon-512.png"),
    "/icon-maskable-512.png": icon("icon-maskable-512.png"),
  };
}
