import type { AuditDefect } from "@/server/domain/audit-defect";

/**
 * 監査が見つけた不具合を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。題と本文と参照は、監査のエージェントが書いた文である。
 * `workItem` は、不具合から追加した、生きているタスク。なければ null。
 *
 * @param defect ユースケースの答え。
 */
export function toAuditDefectResponse(defect: AuditDefect) {
  return {
    number: defect.number,
    severity: defect.severity,
    treatment: defect.treatment,
    title: defect.title,
    body: defect.body,
    references: defect.references,
    at: defect.at.toISOString(),
    audit: { id: defect.audit.id, number: defect.audit.number },
    pullRequest: defect.pullRequest,
    product:
      defect.product === null
        ? null
        : { id: defect.product.id, name: defect.product.name },
    repository: defect.repository,
    workItem:
      defect.workItem === null
        ? null
        : {
            id: defect.workItem.id,
            number: defect.workItem.number,
            status: defect.workItem.status,
          },
  };
}

/**
 * 監査が見つけた不具合の一覧を、画面の API の応答の形にする。
 *
 * 本文と参照は載せない。一覧に出さず、詳細が読むため。
 *
 * @param defects ユースケースの答え。並びは変えない。
 */
export function toAuditDefectsResponse(defects: readonly AuditDefect[]) {
  return {
    defects: defects.map((defect) => {
      const {
        body: _body,
        references: _references,
        ...row
      } = toAuditDefectResponse(defect);
      return row;
    }),
  };
}
