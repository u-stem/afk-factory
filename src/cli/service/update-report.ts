/**
 * `afkctl update --check --json` が標準出力に出す報告の形。
 *
 * サーバーの見張りが、この報告を読む(`src/server/infrastructure/afkctl/afkctl-updater.ts`)。
 * サーバーは CLI を import できないので、形はサーバー側にも写してある。
 * 食い違いは、`update-report.small.test.ts` が、CLI の出力をサーバーの読み方に通して見つける。
 */

/** 報告の形の版。形を変えるときに上げる。サーバーは、知らない版を読まない。 */
export const UPDATE_REPORT_FORMAT = 1;

/** 新しい版があっても、更新できない理由。 */
export const UPDATE_BLOCKERS = ["dirty", "diverged"] as const;

/** 更新できない理由。`dirty` はコミットしていない変更があること、`diverged` は更新先に含まれないコミットがあること。 */
export type UpdateBlocker = (typeof UPDATE_BLOCKERS)[number];

/** リリースか、チェックアウトの位置。 */
type ReportedVersion = {
  /** リリースのタグ(`vX.Y.Z`)。タグがなければ null。 */
  readonly tag: string | null;
  /** 完全なコミット。 */
  readonly commit: string;
};

/** 報告。 */
export type UpdateReport = {
  readonly format: typeof UPDATE_REPORT_FORMAT;
  /** サービスとして動いているサーバーの情報。サービスでなければ null。 */
  readonly service: { readonly port: number } | null;
  /** チェックアウトの今の位置。サービスでなければ null。 */
  readonly head: ReportedVersion | null;
  /** 選んだ、いちばん新しいリリース。サービスでなければ null。 */
  readonly latest: (ReportedVersion & { readonly tag: string }) | null;
  /** チェックアウトより新しいリリースがあるか。 */
  readonly update: boolean;
  /** 新しいリリースがあるとき、更新できない理由。更新できるか、新しいリリースがなければ null。 */
  readonly blocker: UpdateBlocker | null;
};

/** 見張っているサーバーが、サービスではないときの報告。git も gh も呼ばずに作る。 */
export function notServiceReport(): UpdateReport {
  return {
    format: UPDATE_REPORT_FORMAT,
    service: null,
    head: null,
    latest: null,
    update: false,
    blocker: null,
  };
}

/**
 * 報告を、標準出力に出す1行にする。
 *
 * @param report 出す報告。
 */
export function formatReport(report: UpdateReport): string {
  return JSON.stringify(report);
}
