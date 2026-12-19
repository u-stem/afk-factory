import type { Factory } from "@/client/features/factory/api/factory-api";
import { code, plain, type TextPart } from "@/client/lib/text-parts";
import { shortCommit } from "@/shared/version-text";

// 新しいリリースがあるが、更新できないときの、理由の文。
const BLOCKER_SENTENCES = {
  dirty: "チェックアウトにコミットしていない変更があるため、更新できません。",
  diverged: "チェックアウトに独自のコミットがあるため、更新できません。",
} as const;

/**
 * 設定の「版」の行に出す、新しい版の状態の文を作る。
 *
 * 更新の手順の名前(`afkctl update`)は、コードの字体の片にする。
 *
 * @param update ファクトリーの状態の `update`。
 * @returns 文の片の並び。
 */
export function updateParts(update: Factory["update"]): TextPart[] {
  switch (update.kind) {
    case "checking":
      return [plain("新しい版を確認しています")];
    case "current":
      return [plain("最新です")];
    case "restart-needed":
      return [
        plain(
          `チェックアウトは ${update.tag ?? shortCommit(update.commit)} です。`,
        ),
        code("afkctl service restart"),
        plain(" で切り替わります。"),
      ];
    case "unknown":
      return [
        plain(
          "新しい版を確認できませんでした。ネットワークと gh のログインを確かめてください。",
        ),
      ];
    case "not-service":
      return [
        plain(
          "サービスとして動かしていないため、ここからは更新を確かめられません。",
        ),
      ];
    case "available":
      return update.blocker === null
        ? [
            plain(`${update.tag} があります。`),
            code("afkctl update"),
            plain(" で更新できます。"),
          ]
        : [
            plain(
              `${update.tag} があります。${BLOCKER_SENTENCES[update.blocker]}`,
            ),
          ];
  }
}
