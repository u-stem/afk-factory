import type {
  CiFileList,
  Run,
} from "@/client/features/work-items/api/work-items-api";

/** loader が見る、実行の項目。`Run` のうち、止めた実行かを決める項目だけ。 */
export type HeldCandidate = Pick<
  Run,
  "id" | "result" | "pauseReason" | "resumeRequested"
>;

/**
 * 実行のタブの「ワークフローの変更」の節に出す、止めた実行とその一覧。
 *
 * `failed` は、一覧を読めなかった(通信の失敗か、サーバーのエラー)こと。節は、読めなかったことと「再読み込み」を出し、「push してよい」を出さない。
 */
export type CiFilesData =
  | {
      readonly kind: "loaded";
      readonly runId: string;
      readonly list: CiFileList;
    }
  | { readonly kind: "failed"; readonly runId: string };

/**
 * 詳細の画面の loader が、止めた実行の CI のファイルを読むものを作る。
 *
 * 作業項目の今の実行(新しい順の先頭)が、理由 `ci_files_changed` の一時停止で、「push してよい」をまだ押していないときだけ読む。
 * 押した後は節を出さないので、読まない。
 * 読めなかったときは、例外を投げずに `failed` を返す。投げると詳細の画面ごとエラーの画面に替わり、止めた項目を「中止」できなくなるため。
 *
 * @param api 一覧を読む関数(`fetchCiFiles`)。テストは偽の関数を渡す。
 * @returns 作業項目の ID と実行(新しい順)を受け取り、節に出すものを返す `load`。出さないときは null。
 */
export function createCiFilesLoader(api: {
  readonly list: (id: string, runId: string) => Promise<CiFileList | undefined>;
}): {
  readonly load: (
    itemId: string,
    runs: readonly HeldCandidate[],
  ) => Promise<CiFilesData | null>;
} {
  return {
    load: async (itemId, runs) => {
      const [run] = runs;
      if (
        run === undefined ||
        run.result !== "paused" ||
        run.pauseReason !== "ci_files_changed" ||
        run.resumeRequested
      ) {
        return null;
      }
      const list = await api
        .list(itemId, run.id)
        .catch(() => "failed" as const);
      if (list === "failed") return { kind: "failed", runId: run.id };
      return list === undefined
        ? null
        : { kind: "loaded", runId: run.id, list };
    },
  };
}
