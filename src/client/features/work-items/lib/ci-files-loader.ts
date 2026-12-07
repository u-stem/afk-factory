import type {
  CiFileContentAnswer,
  CiFileList,
  Run,
} from "@/client/features/work-items/api/work-items-api";
import { preloadedFiles } from "@/client/features/work-items/lib/ci-file-diff";

/** loader が見る、実行の項目。`Run` のうち、止めた実行かを決める項目だけ。 */
export type HeldCandidate = Pick<
  Run,
  "id" | "result" | "pauseReason" | "resumeRequested"
>;

/** 画面に出せる中身の答え。読めなかった答え(`stale`、`failed`)は持たない。 */
export type LoadedContent = Extract<
  CiFileContentAnswer,
  { readonly kind: "text" | "binary" | "too_large" }
>;

/**
 * 実行のタブの「ワークフローの変更」の節に出す、止めた実行とその一覧と、前もって読んだ中身(パスごと)。
 *
 * `failed` は、一覧を読めなかった(通信の失敗か、サーバーのエラー)こと。節は、読めなかったことと「再読み込み」を出し、「承認して進める」を出さない。
 */
export type CiFilesData =
  | {
      readonly kind: "loaded";
      readonly runId: string;
      readonly list: CiFileList;
      readonly contents: Readonly<Record<string, LoadedContent>>;
    }
  | { readonly kind: "failed"; readonly runId: string };

/**
 * 中身の答えが、画面に出せるものか。
 *
 * @param answer 中身を読んだ答え。
 */
export function isLoaded(answer: CiFileContentAnswer): answer is LoadedContent {
  return (
    answer.kind === "text" ||
    answer.kind === "binary" ||
    answer.kind === "too_large"
  );
}

/**
 * 詳細の画面の loader が、止めた実行の CI のファイルを読むものを作る。
 *
 * 作業項目の今の実行(新しい順の先頭)が、理由 `ci_files_changed` の一時停止で、「承認して進める」をまだ押していないときだけ読む。
 * 押した後は節を出さないので、読まない。
 * 読めなかったときは、例外を投げずに `failed` を返す。投げると詳細の画面ごとエラーの画面に替わり、止めた項目を「中止」できなくなるため。
 * ただし、同じ止めた実行で、前に一覧を読めていれば、その一覧を返す。読み直しの失敗で、読めていた一覧が「読み込めませんでした」に替わらないようにするため。
 * 止めた実行でなくなったとき(null を返すとき)は、前の一覧を捨てる。
 * 差分を開いて出すファイルは、中身も前もって読む。選び方は `preloadedFiles` が決める。
 * 画面を開いた後に差分が現れて、下のものが動かないようにするため。
 * 読んだ中身は、止めた実行と止めたコミットが同じあいだ覚え、読み直しのたびに読まない。
 * 読めなかった中身は覚えず、その差分には「差分を表示」を出す。
 *
 * @param api 一覧を読む関数(`fetchCiFiles`)と、中身を読む関数(`fetchCiFileContent`)。テストは偽の関数を渡す。
 * @returns 作業項目の ID と実行(新しい順)を受け取り、節に出すものを返す `load`。出さないときは null。
 */
export function createCiFilesLoader(api: {
  readonly list: (id: string, runId: string) => Promise<CiFileList | undefined>;
  readonly content: (
    id: string,
    runId: string,
    path: string,
    head: string,
  ) => Promise<CiFileContentAnswer>;
}): {
  readonly load: (
    itemId: string,
    runs: readonly HeldCandidate[],
  ) => Promise<CiFilesData | null>;
} {
  // 読んだ中身。止めた実行と止めたコミットの組ごとに持ち、組が替わったら捨てる。
  let cache: {
    readonly key: string;
    readonly contents: Map<string, LoadedContent>;
  } | null = null;
  // 最後に読めた一覧。止めた実行でなくなったら捨てる。
  let last: Extract<CiFilesData, { kind: "loaded" }> | null = null;
  return {
    load: async (itemId, runs) => {
      const [run] = runs;
      if (
        run === undefined ||
        run.result !== "paused" ||
        run.pauseReason !== "ci_files_changed" ||
        run.resumeRequested
      ) {
        last = null;
        return null;
      }
      const list = await api
        .list(itemId, run.id)
        .catch(() => "failed" as const);
      if (list === "failed") {
        if (last?.runId === run.id) return last;
        last = null;
        return { kind: "failed", runId: run.id };
      }
      if (list === undefined) {
        last = null;
        return null;
      }
      const key = `${run.id} ${list.head}`;
      if (cache === null || cache.key !== key) {
        cache = { key, contents: new Map() };
      }
      const { contents } = cache;
      const wanted = preloadedFiles(list.files).filter(
        (file) => !contents.has(file.path),
      );
      const answers = await Promise.all(
        wanted.map(async (file) => ({
          path: file.path,
          answer: await api.content(itemId, run.id, file.path, list.head),
        })),
      );
      for (const { path, answer } of answers) {
        if (isLoaded(answer)) contents.set(path, answer);
      }
      last = {
        kind: "loaded",
        runId: run.id,
        list,
        contents: Object.fromEntries(contents),
      };
      return last;
    },
  };
}
