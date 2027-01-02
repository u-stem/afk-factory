import type { AuditSeverity } from "@/server/domain/audit-attribution";
import type {
  AuditCounts,
  AuditFindingText,
  AuditProposalFix,
  AuditProposalSource,
  AuditSightingRow,
  KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";

/**
 * 監査の指摘が挙げた、ファクトリーの提案の台帳。読むだけである。
 *
 * 数えた記録は、監査の報告が確定する状態の変更が、同じトランザクションで書く(`StatusChange` の `auditSightings`)。
 * 案から足すタスクとその結びは、`AuditProposalLinkStore` が書く。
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
   * 削除の印を付けた監査のタスクも含める。完全に消すまでは、記録が残るため。
   * 記録は、時刻の古い順に返す。同じ時刻なら、監査のタスクの ID、指摘の位置の順にする。
   *
   * @param period 期間。始まりは含み、終わりは含まない。
   * @param scope 絞り込み。監査の数と記録の両方に、同じものを掛ける。プロダクトは監査のタスクで、リポジトリは監査の実行(報告を持つ最新のもの。報告がなければ最新のもの)で決める。実行がない監査だけは、タスクのリポジトリで決める。省くと絞らない。
   */
  read(
    period: MetricsPeriod,
    scope?: MetricsScope,
  ): {
    readonly audits: AuditCounts;
    readonly rows: readonly AuditSightingRow[];
  };

  /**
   * いまある案のすべてを、案を挙げた指摘の所在と、いちばん新しく結んだタスクを添えて返す。
   *
   * 期間では絞らない。削除の印を付けた監査のタスクの指摘も含める(`read` と同じ)。
   * 結んだタスクは、中止か削除のものも返す。人がやめた案を見分けるため。
   * 指摘の文は返さない(`findingTexts`)。番号の順に返す。
   */
  sources(): readonly AuditProposalSource[];

  /**
   * 案から前に足して、完了したタスクを返す。新しく結んだ順である。
   *
   * 完了した後に削除したタスクも返す。もう一度直すときに、前の直しを伝えるため。完全に消したタスクは、結びも消えるので返さない。
   *
   * @param number 案の番号。
   */
  fixes(number: number): readonly AuditProposalFix[];

  /**
   * 監査の報告から、指摘の見出しと本文を読む。
   *
   * 監査のタスクの、報告を持つ最新の実行の報告を読む。指摘の位置は、報告の指摘の並びの位置である。
   * 報告が読み戻せないか、位置が範囲の外なら、その指摘は undefined にする。投げない。
   * 位置の指摘の見出しの重さの印が、記録した重さ(`severity`)と合わないときも、undefined にする。
   * 報告が書き直されて、位置が動き、別の指摘を引用しないようにするため。
   *
   * @param refs 読む指摘。監査のタスクの ID と、報告の指摘の位置と、記録した重さ。
   * @returns `refs` と同じ並びの、指摘の文。
   */
  findingTexts(
    refs: readonly {
      readonly workItemId: string;
      readonly findingIndex: number;
      readonly severity: AuditSeverity;
    }[],
  ): readonly (AuditFindingText | undefined)[];
}
