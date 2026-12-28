import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { SavedFilterStore } from "@/server/application/ports/saved-filter-store";
import {
  FILTER_NAME_TAKEN,
  type SavedFilter,
  type SavedFilterFieldError,
  validateSavedFilterName,
} from "@/server/domain/saved-filter";
import type { Result } from "@/server/domain/validation";
import type { WorkFilter } from "@/server/domain/work-filter";

type Refused<Reason extends string> = {
  readonly ok: false;
  readonly reason: Reason;
  readonly errors: readonly SavedFilterFieldError[];
};

/** 保存したフィルターの、読み出しと、足す、変える、消す。 */
export type SavedFilters = {
  list(): readonly SavedFilter[];
  /** 名前が決まりに合わなければ `invalid`、同じ名前があれば `conflict` を返す。 */
  add(input: {
    readonly name: string;
    readonly filter: WorkFilter;
  }):
    | { readonly ok: true; readonly id: string }
    | Refused<"invalid" | "conflict">;
  /** 省いたものは変えない。ないものには `not_found` を返す。ほかは `add` と同じである。 */
  update(
    id: string,
    changes: {
      readonly name?: string | undefined;
      readonly filter?: WorkFilter | undefined;
    },
  ): { readonly ok: true } | Refused<"invalid" | "conflict" | "not_found">;
  /** なければ false を返す。 */
  remove(id: string): boolean;
};

const CONFLICT = {
  ok: false,
  reason: "conflict",
  errors: [FILTER_NAME_TAKEN],
} as const;

/**
 * 保存したフィルターを扱うユースケースを作る。
 *
 * @param deps 保存先と、時刻と ID の ports。
 */
export function createSavedFilters({
  store,
  clock,
  idGenerator,
}: {
  readonly store: SavedFilterStore;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): SavedFilters {
  return {
    list: () => store.list(),
    add({ name, filter }) {
      const valid = validateSavedFilterName(name);
      if (!valid.ok) return { ...valid, reason: "invalid" };
      const id = idGenerator.generate();
      const added = store.add({
        id,
        name: valid.value,
        filter,
        createdAt: clock.now(),
      });
      return added === "name_taken" ? CONFLICT : { ok: true, id };
    },
    update(id, { name, filter }) {
      const valid = validName(name);
      if (!valid.ok) return { ...valid, reason: "invalid" };
      switch (store.update(id, { name: valid.value, filter })) {
        case "updated":
          return { ok: true };
        case "name_taken":
          return CONFLICT;
        case "not_found":
          return { ok: false, reason: "not_found", errors: [] };
      }
    },
    remove: (id) => store.remove(id),
  };
}

// 省いた名前は、確かめずに、省いたまま渡す。
function validName(
  name: string | undefined,
): Result<string | undefined, SavedFilterFieldError> {
  return name === undefined
    ? { ok: true, value: undefined }
    : validateSavedFilterName(name);
}
