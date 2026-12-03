import type { Clock } from "@/server/application/ports/clock";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  applyProductRename,
  NAME_TAKEN,
  type ProductFieldError,
  validateProductName,
} from "@/server/domain/product";

type RenameProductResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "conflict";
      readonly errors: readonly ProductFieldError[];
    }
  | { readonly ok: false; readonly reason: "not_found" };

export type RenameProduct = (
  id: string,
  input: { readonly name: string },
) => RenameProductResult;

/**
 * プロダクトの名前を変えるユースケースを作る。
 *
 * 名前が変わらないときは、書かず、更新日時も進めない。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 変えたら成功を、名前が決まりに合わなければ `invalid` を、ほかのプロダクトと名前がぶつかれば `conflict` を、
 *   プロダクトがなければ `not_found` を返す関数。
 */
export function createRenameProduct(deps: {
  readonly repository: ProductRepository;
  readonly clock: Clock;
}): RenameProduct {
  return (id, input) => {
    // 決まりに合うと分かってから、保存先と時刻を使う。
    const name = validateProductName(input.name);
    if (!name.ok) return { ok: false, reason: "invalid", errors: name.errors };
    const current = deps.repository.findById(id);
    if (current === undefined) return { ok: false, reason: "not_found" };
    const next = applyProductRename(current, name.value);
    if (next === undefined) return { ok: true };
    // bun:sqlite は同期で、このユースケースも同期で走る。読んでから書くまでに、ほかの書き込みは入らない。
    const written = deps.repository.rename(id, next, deps.clock.now());
    if (written === "renamed") return { ok: true };
    if (written === "not_found") return { ok: false, reason: "not_found" };
    return { ok: false, reason: "conflict", errors: [NAME_TAKEN] };
  };
}
