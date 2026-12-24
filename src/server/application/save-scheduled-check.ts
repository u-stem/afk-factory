import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LocalCalendar } from "@/server/application/ports/local-calendar";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ScheduledCheckStore } from "@/server/application/ports/scheduled-check-store";
import type { RefreshConfig } from "@/server/application/refresh-config";
import type { GhFailure } from "@/server/domain/gh-failure";
import {
  nextDays,
  type Schedule,
  scheduleErrors,
} from "@/server/domain/scheduled-check";
import type { FieldError } from "@/server/domain/validation";

/** 人が画面で決めた流し方。`command` は、人が見て認めたコマンドの全文。 */
type SaveScheduledCheckInput = {
  readonly repositoryId: string;
  readonly name: string;
  readonly command: string;
  readonly enabled: boolean;
  readonly schedule: Schedule;
  readonly passGhLogin: boolean;
};

/**
 * 今の状態では保存できない理由。
 *
 * - `config_unreadable`: 設定のファイルがないか、読めないか、形が正しくない
 * - `not_in_config`: 設定のファイルに、その名前の登録がない
 * - `command_changed`: 登録のコマンドが、人が見たものと違う
 * - `scheduled_elsewhere`: ほかのプロダクトが、同じ登録を流している
 */
type SaveConflict =
  | "config_unreadable"
  | "not_in_config"
  | "command_changed"
  | "scheduled_elsewhere";

/** 保存できなかったこと。`unavailable` は、gh で問い合わせられず、設定のファイルを確かめられなかったこと。 */
type SaveRefusal =
  | { readonly ok: false; readonly reason: "not_found" | SaveConflict }
  | {
      readonly ok: false;
      readonly reason: "unavailable";
      readonly failure: GhFailure;
    };

export type SaveScheduledCheck = (
  productId: string,
  input: SaveScheduledCheckInput,
) => Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | SaveRefusal
>;

type Deps = {
  readonly products: Pick<ProductRepository, "findById">;
  readonly store: Pick<ScheduledCheckStore, "list" | "save">;
  readonly refreshConfig: RefreshConfig;
  readonly calendar: LocalCalendar;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
};

// 今より後の、いちばん早い時刻。
function nextDueAt(
  { calendar, clock }: Pick<Deps, "calendar" | "clock">,
  schedule: Schedule,
): Date {
  const now = clock.now();
  const [first, second] = nextDays(schedule, calendar.dateOf(now));
  const due = calendar.instantOf(first, schedule.minuteOfDay);
  return due.getTime() > now.getTime()
    ? due
    : calendar.instantOf(second, schedule.minuteOfDay);
}

// 人が見たコマンドを、今の設定のファイルと比べる。同じなら undefined。
async function commandRefusal(
  deps: Pick<Deps, "refreshConfig">,
  productId: string,
  fullName: string,
  input: SaveScheduledCheckInput,
): Promise<SaveRefusal | undefined> {
  const outcome = await deps.refreshConfig(productId, fullName);
  if (outcome.kind === "failed") {
    return { ok: false, reason: "unavailable", failure: outcome.failure };
  }
  if (outcome.kind !== "checked" || outcome.read.kind !== "present") {
    return { ok: false, reason: "config_unreadable" };
  }
  const registration = outcome.read.config.scheduledChecks?.find(
    ({ name }) => name === input.name,
  );
  if (registration === undefined) return { ok: false, reason: "not_in_config" };
  return registration.run === input.command
    ? undefined
    : { ok: false, reason: "command_changed" };
}

/**
 * 定期の確認の流し方を保存し、人が見たコマンドを、認めたコマンドとして残すユースケースを作る。
 *
 * 保存の前に、設定のファイルを読み直し、人が見たコマンドが今のものと同じかを確かめる。違えば、書かずに断る。
 * ただし、もう認めたコマンドのまま切にするときは、読み直さない。リポジトリを読めない間も、流すのを止められるようにするため。
 *
 * @param deps プロダクトと流し方の保存先、設定のファイルを読み直すもの、この Mac の暦、時刻、ID。
 * @returns 流し方を受け取り、保存するか、断った理由を返す関数。プロダクトかリポジトリがなければ `not_found`、gh で問い合わせられなければ `unavailable`。
 */
export function createSaveScheduledCheck(deps: Deps): SaveScheduledCheck {
  return async (productId, input) => {
    const errors = scheduleErrors(input.schedule);
    if (errors.length > 0) return { ok: false, reason: "invalid", errors };
    const { repositoryId, name, command, enabled, schedule } = input;
    const repository = deps.products
      .findById(productId)
      ?.repositories.find(({ id }) => id === repositoryId);
    if (repository === undefined) return { ok: false, reason: "not_found" };
    const approved = deps.store
      .list(productId)
      .some(
        (setting) =>
          setting.repositoryId === repositoryId &&
          setting.name === name &&
          setting.approvedCommand === command,
      );
    if (enabled || !approved) {
      const refusal = await commandRefusal(
        deps,
        productId,
        repository.fullName,
        input,
      );
      if (refusal !== undefined) return refusal;
    }
    const saved = deps.store.save({
      id: deps.idGenerator.generate(),
      productId,
      repositoryId,
      name,
      enabled,
      approvedCommand: command,
      schedule,
      passGhLogin: input.passGhLogin,
      nextDueAt: enabled ? nextDueAt(deps, schedule) : null,
    });
    switch (saved) {
      case "saved":
        return { ok: true };
      // 読み直す間に、プロダクトを消したか、リポジトリを外した。
      case "repository_not_found":
        return { ok: false, reason: "not_found" };
      case "scheduled_elsewhere":
        return { ok: false, reason: "scheduled_elsewhere" };
    }
  };
}
