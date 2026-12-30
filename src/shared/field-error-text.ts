import type { ApiFieldError } from "@/shared/api-types";

// 今は変えられない欄(`locked`)の文。
// 既定の文は、進行中、一時停止、入力待ち、確認待ちのタスクと、結果が出た後(完了も含む)の調査の、プロダクトかリポジトリを変えようとしたことを表す。
// 開いている間に着手されたときなどに届く。画面は、結果が出た後の調査には、編集を出さない。
// 種別の locked は、流れをまたぐ変更(初期設定へ、初期設定から、調査へ、調査から)を表す。状態によらず、断る。
// タイトルと説明の locked は、確認待ちと完了の調査の問いを変えようとしたことを表す。
// 原因のタスクの locked は、結んだ原因のタスクを外さずに、不具合から別の種別へ変えようとしたことを表す。
// パターンの locked は、実行が作業を始めた後(進行中、一時停止、入力待ち、確認待ち、完了、続きのある中止)に、パターンを変えようとしたことを表す。
// ファクトリーに選び直させる変更の locked も、同じ状態で送ったことを表す。
// 開始日時と「録画を残す」の locked は、着手待ちでも保留でもないタスクの、その値を変えようとしたことを表す。
function lockedText(field: string): string {
  switch (field) {
    case "kind":
      return "初期設定と調査の種別はあとから変えられません。";
    case "causedBy":
      return "原因のタスクを外してから、種別を変えてください。";
    case "pattern":
    case "returnPatternToFactory":
      return "着手した後は、変えられません。";
    case "startAfter":
    case "recording":
      return "変えられるのは、着手待ちと保留の間だけです。";
    case "title":
    case "description":
      return "調査は結果が出た後（確認待ちと完了）は、タイトルと説明を変えられません。";
    default:
      return "進行中、一時停止、入力待ち、確認待ちの間と、調査の結果が出た後は変えられません。";
  }
}

// 選べない値の文。欄ごとに、理由が違う。
function invalidValueText(field: ApiFieldError["field"]): string {
  // プロダクトの欄の invalid_value は、選んだプロダクトが別のタブなどで消されたことを表す。
  // リポジトリの欄の invalid_value は、選んだリポジトリがプロダクトから外されたか、プロダクトが変わったことを表す。
  switch (field) {
    case "productId":
      return "選んだプロダクトは削除されました。選び直してください。";
    case "repository":
      return "このリポジトリは選べません。選び直してください。";
    // 原因のタスクの invalid_value は、結べないタスクを選んだこと(ない、削除した、実装のタスクでない、自分自身)と、不具合以外のタスクに結ぼうとしたことを表す。
    case "causedBy":
      return "原因に選べません。不具合のタスクに、削除していない機能、不具合、改善のタスクだけを関連付けられます。";
    // 開始日時の invalid_value は、過ぎているか、上限(サーバーの `START_AFTER_MAX_AHEAD_MS`)より先であることを表す。
    case "startAfter":
      return "今より後で、366日以内の日時にしてください。";
    // パターンの invalid_value は、種別が選べないパターンを選んだことを表す(初期設定と調査のタスクは、パターンを選べない)。
    case "pattern":
      return "この種別では選べません。";
    // Docker を使うかの invalid_value は、初期設定でないタスクで選んだことを表す。
    case "docker":
      return "「初期設定」のタスクだけで選べます。";
    // ファクトリーに選び直させる変更の invalid_value は、ファクトリーがパターンを選ばないタスク(サーバーの `routesPattern` が偽のタスク)に送ったことを表す。
    // 選び手の invalid_value は、パターンを選ぶことと、ファクトリーに任せることを、同じ変更で送ったことを表す。
    case "patternChosenBy":
      return "パターンを選ぶことと、ファクトリーに任せることは、同時にできません。";
    case "returnPatternToFactory":
      return "ファクトリーに選ばせられるのは、画面、CLI、MCP、GitHub の Issue、点検から追加した、機能、不具合、改善のタスクだけです。設計から分けたサブタスクは、選ばせられません。";
    // 提案の invalid_value は、案の詳細から足すときに、その番号の案がないことを表す。案は消さないので、実際には起きにくい。
    // 案の欄は画面にないので、文はダイアログの下端に出る。
    case "auditProposal":
      return "元にする提案が見つかりません。";
    default:
      return "選択肢から選んでください。";
  }
}

/**
 * サーバーのエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限などの値は、サーバーが返した値を使う。
 *
 * @param error 追加と更新の API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeFieldError(error: ApiFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "invalid_value":
      return invalidValueText(error.field);
    case "locked":
      return lockedText(error.field);
    // out_of_range は、タスクの API は返さない。設定の API と共有する型を網羅するために、形式の誤りと同じ文にする。
    case "out_of_range":
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}
