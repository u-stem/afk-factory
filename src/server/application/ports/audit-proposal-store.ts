import type {
  AuditCounts,
  AuditProposalTreatment,
  AuditSightingRow,
  KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";

/**
 * 監査の指摘が挙げた、ファクトリーの改善の案の台帳。
 *
 * 数えた記録を書くのは、ここではない。監査の報告が確定する状態の変更が、同じトランザクションで書く(`StatusChange` の `auditSightings`)。
 * ここが書くのは、人が選ぶ扱い(`setTreatment`)だけである。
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
   * @param period 期間。始まりは含み、終わりは含まない。
   */
  read(period: MetricsPeriod): {
    readonly audits: AuditCounts;
    readonly rows: readonly AuditSightingRow[];
  };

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
