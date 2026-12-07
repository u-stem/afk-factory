type PwaFile = {
  /** 置き場の中のファイル名。 */
  readonly file: string;
  readonly type: string;
  /** TypeScript のソースか。そうなら、型を外して返す。 */
  readonly script: boolean;
};

const SERVICE_WORKER: PwaFile = {
  file: "sw.ts",
  type: "text/javascript; charset=utf-8",
  script: true,
};
const MANIFEST: PwaFile = {
  file: "manifest.webmanifest",
  type: "application/manifest+json",
  script: false,
};
const ICON_192: PwaFile = {
  file: "icon-192.png",
  type: "image/png",
  script: false,
};
const ICON_512: PwaFile = {
  file: "icon-512.png",
  type: "image/png",
  script: false,
};
const ICON_MASKABLE_512: PwaFile = {
  file: "icon-maskable-512.png",
  type: "image/png",
  script: false,
};

const transpiler = new Bun.Transpiler({ loader: "ts" });

/**
 * サービスワーカー、manifest、アイコンを、決まったパスで配るルートを作る。
 *
 * どれも、ページが指す URL を変えないため、ハッシュを付けない。
 * 毎回確かめさせる(`Cache-Control: no-cache`)。サービスワーカーを更新したときに、古いものが残らないため。
 * サービスワーカーは TypeScript で書いてあるので、返すたびに型を外す。
 * ルートは、`"/*"` の全部受けより前に置く。後ろに置くと、`index.html` が返る。
 *
 * @param dir ファイルの置き場(末尾が `/` の URL)。
 * @returns パスから、応答を返す関数への対応。
 */
export function createPwaRoutes(dir: URL) {
  const serve = (entry: PwaFile) => async () => {
    const file = Bun.file(new URL(entry.file, dir));
    const body = entry.script
      ? await transpiler.transform(await file.text())
      : file;
    return new Response(body, {
      headers: { "Content-Type": entry.type, "Cache-Control": "no-cache" },
    });
  };
  return {
    "/sw.js": serve(SERVICE_WORKER),
    "/manifest.webmanifest": serve(MANIFEST),
    "/icon-192.png": serve(ICON_192),
    "/icon-512.png": serve(ICON_512),
    "/icon-maskable-512.png": serve(ICON_MASKABLE_512),
  };
}
