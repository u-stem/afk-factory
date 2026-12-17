import type { AuditSeverity } from "@/server/domain/audit-attribution";
import type {
  AuditCounts,
  AuditProposalLink,
  AuditProposalTreatment,
  AuditSightingRow,
  KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import type {
  AuditFindingText,
  AuditProposalDraftSource,
} from "@/server/domain/audit-proposal-draft";
import type { MetricsPeriod } from "@/server/domain/metrics";

/**
 * 監査の指摘が挙げた、ファクトリーの改善の案の台帳。
 *
 * 数えた記録を書くのは、ここではない。監査の報告が確定する状態の変更が、同じトランザクションで書く(`StatusChange` の `auditSightings`)。
 * ここが書くのは、人が選ぶ扱い(`setTreatment`)だけである。案から足す作業項目とその結びは、`AuditProposalLinkStore` が書く。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface AuditProposalStore {
  /** いまある案の番号を、扱いによらずすべて返す。報告の指摘が選んだ番号が、実在するかを確かめるのに使う。 */
  numbers(): ReadonlySet<number>;

  /**
   * いまある案を、全期間の回数と最後に挙げられた時刻を添えて返す。扱いによらずすべて返す。
   * 載せる案を選ぶのは domain である(`selectProposalsForPrompt`)。並びは決めない。
   */
  known(): readonly KnownAuditProposal[];

  /**
   * 期間の、監査の数と、指摘が案に当たった記録を返す。
   *
   * 期間は、記録の時刻(報告が確定した時刻)で絞る。監査の数だけは、監査を足した時刻で絞る。
   * 削除の印を付けた監査の項目も含める。完全に消すまでは、記録が残るため。
   * 記録は、時刻の古い順に返す。同じ時刻なら、監査の項目の ID、指摘の位置の順にする。
   *
   * 結んだ作業項目(`links`)は、期間では絞らない。案ごとに、削除の印がなく、中止でもない項目のうち、いちばん新しく結んだ1件を返す。
   * 完了した項目は、生きているので返す。結んだ項目が、どれも生きていない案は、返さない。
   *
   * @param period 期間。始まりは含み、終わりは含まない。
   */
  read(period: MetricsPeriod): {
    readonly audits: AuditCounts;
    readonly rows: readonly AuditSightingRow[];
    readonly links: readonly AuditProposalLink[];
  };

  /**
   * 案から作業項目の下書きを作る元を読む。
   *
   * 案を挙げた指摘すべての所在を、期間で絞らずに返す。削除の印を付けた監査の項目の指摘も含める(`read` と同じ)。
   * 指摘の文は返さない(`findingTexts`)。
   *
   * @param number 案の番号。
   * @returns 案と指摘の所在。その番号の案がなければ undefined。
   */
  draftSource(number: number): AuditProposalDraftSource | undefined;

  /**
   * 監査の報告から、指摘の見出しと本文を読む。
   *
   * 監査の項目の、報告を持つ最新の実行の報告を読む。指摘の位置は、報告の指摘の並びの位置である。
   * 報告が読み戻せないか、位置が範囲の外なら、その指摘は undefined にする。投げない。
   * 位置の指摘の見出しの重さの印が、記録した重さ(`severity`)と合わないときも、undefined にする。
   * 報告が書き直されて、位置が動き、別の指摘を引用しないようにするため。
   *
   * @param refs 読む指摘。監査の項目の ID と、報告の指摘の位置と、記録した重さ。
   * @returns `refs` と同じ並びの、指摘の文。
   */
  findingTexts(
    refs: readonly {
      readonly workItemId: string;
      readonly findingIndex: number;
      readonly severity: AuditSeverity;
    }[],
  ): readonly (AuditFindingText | undefined)[];

  /**
   * 扱いが `open` の案の数を返す。
   *
   * 数えるのは、`read` が返す記録のどれかに当たる案だけである。残っている記録が0件の案は、一覧に出ないので、数えない。
   * 期間では絞らない。
   */
  openCount(): number;

  /**
   * 案の扱いを変える。人の選びだけが呼ぶ。
   *
   * 今の扱いと同じなら、何も書かない。
   * 案の題と、数えた記録は、変えない。
   *
   * @param input `number` は案の番号。`treatment` は新しい扱い。
   * @returns その番号の案があれば true。なければ、何も書かず false。
   */
  setTreatment(input: {
    readonly number: number;
    readonly treatment: AuditProposalTreatment;
  }): boolean;
}
