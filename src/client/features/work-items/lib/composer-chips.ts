import type { ShownFields } from "@/client/features/work-items/lib/shown-fields";
import { startAfterLabel } from "@/client/features/work-items/lib/start-after-day";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import { shownPatternOf } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { documentsOf } from "@/shared/flow-pattern";
import {
  CHOSEN_TEXT,
  FIELD_LABELS,
  FLOW_FIELD_LABEL,
  KIND_LABELS,
  preImplementationText,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

/** 札で選ぶ欄。画像のほかは、エラーを結ぶ欄(`ErrorField`)と同じ名前である。 */
export type ComposerField = keyof ShownFields | "kind" | "images";

/** 説明の下に並べる札。スマホでは、キーボードのすぐ上になる。 */
export type ComposerChip = {
  readonly field: ComposerField;
  /** 札に出す文。選んでいない欄は、短い名前を出す。 */
  readonly text: string;
  /** 読み上げの名前。欄の名前と、選んだものを言う。 */
  readonly name: string;
  /** 人が選んだものがあるか。なければ、控えめな色で出す。 */
  readonly chosen: boolean;
};

/** 欄の名前。スマホの面の見出しにもなる。 */
export const COMPOSER_FIELD_LABELS = {
  productId: FIELD_LABELS.productId,
  repository: FIELD_LABELS.repository,
  kind: FIELD_LABELS.kind,
  causedBy: FIELD_LABELS.causedBy,
  pattern: FLOW_FIELD_LABEL,
  images: "画像を付ける",
  recording: FIELD_LABELS.recording,
  docker: FIELD_LABELS.docker,
  startAfter: FIELD_LABELS.startAfter,
} as const satisfies Record<ComposerField, string>;

type ChipInput = {
  /** 条件で出入りする欄を、今出すか(`shownFieldsOf`)。 */
  readonly shown: ShownFields;
  readonly values: Pick<
    WorkItemFormValues,
    "kind" | "causedBy" | "pattern" | "startAfter" | "recording"
  >;
  /** 「ファクトリーに任せる」が入っているか。 */
  readonly factoryChooses: boolean;
  /** 「Docker を使う」が入っているか。 */
  readonly docker: boolean;
  /** 選んだプロダクト。未定なら undefined。 */
  readonly product: ProductOption | undefined;
  /** 選んだリポジトリの `owner/name`。未定なら null。 */
  readonly repository: string | null;
  /** 付けている画像の枚数。画像の札を出さない画面では undefined。 */
  readonly imageCount: number | undefined;
  /** 今の時刻。開始日時の年を省くかを決める。 */
  readonly now: Date;
};

// 欄の名前と、選んだものを、読み上げの名前にする。
function nameOf(field: ComposerField, value: string): string {
  return `${COMPOSER_FIELD_LABELS[field]}: ${value}`;
}

function placementChips({
  product,
  repository,
}: ChipInput): readonly ComposerChip[] {
  return [
    {
      field: "productId",
      text: product?.name ?? COMPOSER_FIELD_LABELS.productId,
      name: nameOf("productId", product?.name ?? UNDECIDED_TEXT),
      chosen: product !== undefined,
    },
    {
      field: "repository",
      // 持ち主の名前は、プロダクトの中ではほとんど同じなので、札では省く。
      text: repository?.split("/").at(-1) ?? COMPOSER_FIELD_LABELS.repository,
      name: nameOf("repository", repository ?? UNDECIDED_TEXT),
      chosen: repository !== null,
    },
  ];
}

function flowText({ values, factoryChooses }: ChipInput): string {
  if (factoryChooses) return "おまかせ";
  const pattern = shownPatternOf(values.kind, values.pattern);
  return documentsOf(pattern).length === 0
    ? "すぐに実装"
    : preImplementationText(pattern);
}

function workChips(input: ChipInput): readonly ComposerChip[] {
  const { kind, causedBy } = input.values;
  const cause = causedBy === null ? undefined : workItemRef(causedBy.number);
  const flow = flowText(input);
  return [
    {
      field: "kind",
      text: KIND_LABELS[kind],
      name: nameOf("kind", KIND_LABELS[kind]),
      chosen: true,
    },
    {
      field: "causedBy",
      text: cause ?? "原因",
      name: nameOf(
        "causedBy",
        causedBy === null ? "なし" : `${cause} ${causedBy.title}`,
      ),
      chosen: causedBy !== null,
    },
    {
      field: "pattern",
      text: flow,
      name: nameOf("pattern", flow),
      chosen: !input.factoryChooses,
    },
  ];
}

function extraChips({
  values: { recording, startAfter },
  docker,
  imageCount = 0,
  now,
}: ChipInput): readonly ComposerChip[] {
  const starts =
    startAfter === "" ? undefined : startAfterLabel(startAfter, now);
  return [
    imageCount === 0
      ? {
          field: "images",
          text: "画像",
          name: COMPOSER_FIELD_LABELS.images,
          chosen: false,
        }
      : {
          field: "images",
          text: `${imageCount}枚`,
          name: `${COMPOSER_FIELD_LABELS.images}（${imageCount}枚）`,
          chosen: true,
        },
    {
      field: "startAfter",
      text: starts ?? COMPOSER_FIELD_LABELS.startAfter,
      name:
        starts === undefined
          ? COMPOSER_FIELD_LABELS.startAfter
          : nameOf("startAfter", starts),
      chosen: starts !== undefined,
    },
    {
      field: "recording",
      text: recording ? COMPOSER_FIELD_LABELS.recording : "録画",
      name: recording
        ? nameOf("recording", CHOSEN_TEXT)
        : COMPOSER_FIELD_LABELS.recording,
      chosen: recording,
    },
    {
      field: "docker",
      text: docker ? COMPOSER_FIELD_LABELS.docker : "Docker",
      name: docker
        ? nameOf("docker", CHOSEN_TEXT)
        : COMPOSER_FIELD_LABELS.docker,
      chosen: docker,
    },
  ];
}

/**
 * 説明の下に並べる札を作る。
 *
 * 並びは、エラーのある最初の欄を決める順(`FIELD_ORDER`)と同じにする。
 * 録画と Docker は、リポジトリと種別によって出入りするので、最後に置く。2つが並ぶことはない。
 *
 * @param input 今の入力と、欄を出す条件。
 * @returns 出す札。種別は、いつも出す。
 */
export function composerChipsOf(input: ChipInput): readonly ComposerChip[] {
  const { shown, imageCount } = input;
  const on = { ...shown, kind: true, images: imageCount !== undefined };
  return [
    ...placementChips(input),
    ...workChips(input),
    ...extraChips(input),
  ].filter(({ field }) => on[field]);
}
