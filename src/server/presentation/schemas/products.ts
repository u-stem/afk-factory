import { z } from "zod";

import { CANDIDATE_PURPOSES } from "@/server/application/list-repository-candidates";
import { isFullName } from "@/server/domain/repository-name";
import { CADENCES } from "@/server/domain/scheduled-check";
import { entityId } from "@/server/presentation/entity-id";

export const repositoryPath = z.object({
  id: entityId,
  repositoryId: entityId,
});

// 外す要求の本文。着手待ち、失敗、マージ後の CI 待ちのタスクが使うことを、利用者が確かめたかを送る。本文がなければ、確かめていないものとする。
export const removeRepositoryBody = z.object({
  confirmed: z.boolean().default(false),
});

export const scheduledCheckPath = z.object({ id: entityId, checkId: entityId });

const [daily, weekly, monthly] = CADENCES;

// 定期の確認の流し方を保存する本文。曜日、日、時刻の範囲は domain が見る。
// `command` は、人が画面で見て認めたコマンドの全文。今の設定のファイルと違えば、保存しない。
export const saveScheduledCheckBody = z.object({
  repositoryId: entityId,
  name: z.string(),
  command: z.string(),
  enabled: z.boolean(),
  schedule: z.discriminatedUnion("cadence", [
    z.object({ cadence: z.literal(daily), minuteOfDay: z.number() }),
    z.object({
      cadence: z.literal(weekly),
      weekday: z.number(),
      minuteOfDay: z.number(),
    }),
    z.object({
      cadence: z.literal(monthly),
      monthDay: z.number(),
      minuteOfDay: z.number(),
    }),
  ]),
  passGhLogin: z.boolean(),
});

// 形だけを見る。文字数などの決まりは domain が見る。追加と名前の変更で共有する。
export const productNameBody = z.object({ name: z.string() });

// プロダクトの Issue のラベルの接頭辞を決める本文。形だけを見る。文字の決まりは domain が見る。
// null と空文字は、ファクトリー全体の接頭辞に合わせることを表す。省くことは許さない。
export const productIssueLabelBody = z.object({
  prefix: z.string().nullable(),
});

// プロダクトの、1回の実行の時間と金額の上限の上書きを決める本文。送った項目だけを変え、省いた項目は変えない。
// null は、全体の設定に従うことに戻す。型と範囲は domain が見る(ファクトリー全体の設定の本文と同じ理由)。
// 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
export const productRunLimitsBody = z
  .object({
    timeLimitMinutes: z.unknown().optional(),
    budgetUsd: z.unknown().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    path: [],
  });

// GitHub のノードの ID の形。gh の引数に渡すので、英数字と `_`、`-`、`=`、`+`、`/` だけを受ける。
const githubNodeId = z.string().regex(/^[A-Za-z0-9_=+/-]{1,200}$/);

// 候補の一覧から選んだリポジトリの ID。サーバーは、この ID で GitHub に確かめ直してから登録する。
export const addRepositoryBody = z.object({ githubId: githubNodeId });

// 「元に戻す」で登録し直すリポジトリ。ふだんは ID を送る。ID を持たない行を外したときだけ、正式な名前を送る。
// 登録とは別の経路にする。外したものを戻す操作を、API を読むだけで見分けられるようにするため。
// 両方の鍵を持つ本文は断る。どちらで引くかを、サーバーが勝手に選ばないため。
export const restoreRepositoryBody = z.union([
  z.strictObject({ githubId: githubNodeId }),
  z.strictObject({ fullName: z.string().refine(isFullName) }),
]);

// 拡張リポジトリを結ぶ要求の本文。候補の一覧から選んだリポジトリの ID だけを送る。
// 欄の名前は、作業するリポジトリの欄(`repository`)と分けて `extension` にする。
// `ifEmpty` が真なら、結んでいるものがないときだけ結ぶ。「元に戻す」が、新しく結んだものを置き換えないために送る。
export const setExtensionBody = z.object({
  githubId: githubNodeId,
  ifEmpty: z.boolean().optional(),
});

// 外す要求の本文。外すリポジトリの ID を送る。今結んでいるものと違えば、外さずに 409 を返す。
export const clearExtensionBody = z.object({ githubId: githubNodeId });

// 拡張リポジトリを新しく作る要求の本文。リポジトリの名前(`name` か `owner/name`)だけを送る。
// 公開の種類や中身は選べない。形だけを見る。名前の決まりは domain が見る。
export const createExtensionRepositoryBody = z.object({ name: z.string() });

// 候補の一覧の問い合わせ。`refresh=1` なら、覚えた一覧を使わずに読み直す。
// `for` は候補の使い道。省くと、作業するリポジトリの候補にする(`work`)。
// 使い道ごとに、もう一方に使われているリポジトリを除く。
export const repositoryCandidatesQuery = z.object({
  refresh: z.literal("1").optional(),
  for: z.enum(CANDIDATE_PURPOSES).default("work"),
});
