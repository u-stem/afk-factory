import { countGraphemes, type Result } from "@/server/domain/validation";
import type { WorkFilter } from "@/server/domain/work-filter";

// フィルターの名前は、一覧の右上のボタンに出る。ボタンが見出しを押しつぶさない長さにする。
const NAME_MAX_LENGTH = 40;

/** 名前を付けて保存した、絞る条件。 */
export type SavedFilter = {
  readonly id: string;
  readonly name: string;
  readonly filter: WorkFilter;
};

/** フィルターの名前が受け付けられない理由。API の 400 と 409 の本文に、そのまま載る。 */
export type SavedFilterFieldError =
  | { readonly field: "name"; readonly code: "required" }
  | { readonly field: "name"; readonly code: "too_long"; readonly max: number }
  | { readonly field: "name"; readonly code: "name_taken" };

/** 保存してあるフィルターと、名前がぶつかったこと。 */
export const FILTER_NAME_TAKEN: SavedFilterFieldError = {
  field: "name",
  code: "name_taken",
};

/**
 * フィルターの名前を、決まりに合うか確かめてから揃える。
 *
 * 前後の空白を除き、NFC に揃えてから数える。ほかのフィルターとの重複は、保存先の一意の制約が受け持つ。
 *
 * @param input 利用者が入力した名前。
 * @returns 決まりに合えば揃えた名前を、合わなければ理由を返す。
 */
export function validateSavedFilterName(
  input: string,
): Result<string, SavedFilterFieldError> {
  const name = input.trim().normalize("NFC");
  const length = countGraphemes(name);
  if (length === 0) {
    return { ok: false, errors: [{ field: "name", code: "required" }] };
  }
  if (length > NAME_MAX_LENGTH) {
    return {
      ok: false,
      errors: [{ field: "name", code: "too_long", max: NAME_MAX_LENGTH }],
    };
  }
  return { ok: true, value: name };
}
