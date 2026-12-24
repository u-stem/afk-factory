import { isOneOf } from "@/server/domain/is-one-of";
import type { StatusActor } from "@/server/domain/work-item-status";

/** 設定の履歴の、変えたものの範囲。ファクトリー全体の設定、プロダクト、プロダクトのリポジトリの行。 */
export const SETTING_CHANGE_SCOPES = [
  "factory",
  "product",
  "repository",
] as const;

export type SettingChangeScope = (typeof SETTING_CHANGE_SCOPES)[number];

/**
 * 設定を変えた入口。サーバーが確かに見分けられるものだけを持つ。
 *
 * - `api`: HTTP の API。画面と `afkctl` が通る。サーバーからは、2つを見分けられない
 * - `mcp`: 利用者の側の MCP の入口
 * - `factory`: ファクトリー自身。人の操作を経ずに書いた
 */
export const SETTING_CHANGE_ENTRIES = ["api", "mcp", "factory"] as const;

export type SettingChangeEntry = (typeof SETTING_CHANGE_ENTRIES)[number];

/**
 * 設定の値。ファクトリー全体の設定の項目は、真偽、数、文字のどれかである。
 * ただし、改善案の作業項目の行き先(`auditItemDestination`)は、文字だけを持つ組で表す。
 * 拡張リポジトリとリポジトリの行と、定期の確認の流し方も、文字だけを持つ組で表す。
 */
export type SettingValue =
  string | number | boolean | { readonly [name: string]: string };

/** プロダクトの範囲の履歴の `key`。足す、消すなどの操作の名前と、変えた項目の名前。 */
export const PRODUCT_CHANGE_KEYS = [
  "added",
  "name",
  "deleted",
  "restored",
  "purged",
  "extension",
  "issueLabelPrefix",
  "timeLimitMinutes",
  "budgetUsd",
] as const;

export type ProductChangeKey = (typeof PRODUCT_CHANGE_KEYS)[number];

/** リポジトリの行の範囲の履歴の `key`。 */
export const REPOSITORY_CHANGE_KEYS = [
  "registered",
  "removed",
  "scheduledCheck",
] as const;

export type RepositoryChangeKey = (typeof REPOSITORY_CHANGE_KEYS)[number];

/** 設定の履歴の1行。 */
export type SettingChange = {
  readonly id: number;
  readonly scope: SettingChangeScope;
  /** 変えたものの ID。ファクトリー全体の設定なら null。 */
  readonly targetId: string | null;
  /** 変えた時点の、プロダクトの名前か `owner/name`。行が後で消えても読めるように持つ。ファクトリー全体の設定なら null。 */
  readonly targetLabel: string | null;
  /** 変えた設定の項目名か、操作の名前。 */
  readonly key: string;
  /** 変える前の値。なかったときは null。 */
  readonly before: SettingValue | null;
  /** 変えた後の値。なくなったときは null。 */
  readonly after: SettingValue | null;
  readonly changedAt: Date;
  readonly actor: StatusActor;
  readonly entry: SettingChangeEntry;
};

/**
 * 読み戻せなかった履歴の1行。
 *
 * 1行が読めなくても、ほかの行を読めるようにするため、値を持たずに、行の ID と、読めなかった列の名前だけを持つ。
 */
export type UnreadableSettingChange = {
  readonly id: number;
  /** 読めなかった列の名前。 */
  readonly unreadable: "scope" | "entry" | "actor" | "before" | "after";
};

/** 履歴の1行。読めた行か、読めなかった行。 */
export type SettingChangeRecord = SettingChange | UnreadableSettingChange;

/**
 * 履歴の1行が、読めた行かを答える。
 *
 * @param record 履歴の1行。
 */
export function isReadableSettingChange(
  record: SettingChangeRecord,
): record is SettingChange {
  return !("unreadable" in record);
}

/**
 * 値が `SettingChangeScope` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isSettingChangeScope(
  value: unknown,
): value is SettingChangeScope {
  return isOneOf(SETTING_CHANGE_SCOPES, value);
}

/**
 * 値が `SettingChangeEntry` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isSettingChangeEntry(
  value: unknown,
): value is SettingChangeEntry {
  return isOneOf(SETTING_CHANGE_ENTRIES, value);
}

/**
 * 入口から、誰が変えたかを決める。
 *
 * ファクトリー自身の書き込みだけが `factory` で、API と MCP は、利用者の代わりの操作なので `human` である。
 * 状態の履歴と同じく、MCP の操作も人として数え、MCP 用の値は足さない。
 *
 * @param entry 設定を変えた入口。
 */
export function settingChangeActor(entry: SettingChangeEntry): StatusActor {
  return entry === "factory" ? "factory" : "human";
}
