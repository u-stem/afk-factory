import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { ComposerField } from "@/client/features/work-items/lib/composer-chips";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import {
  shownPatternOf,
  withDocumentToggled,
} from "@/client/features/work-items/lib/work-item-pattern";
import { repositoriesOf } from "@/client/features/work-items/lib/work-item-repository";
import { plain, type TextPart } from "@/client/lib/text-parts";
import { documentChoiceOf } from "@/shared/flow-pattern";
import { GATE_DOCUMENT_NAMES } from "@/shared/gate-document-text";
import {
  DOCKER_NOTE,
  FACTORY_CHOICE_LABEL,
  FACTORY_CHOICE_PENDING_TEXT,
  FIELD_LABELS,
  KIND_LABELS,
  PRE_IMPLEMENTATION_LABELS,
  RECORDING_NOTE,
  UNDECIDED_TEXT,
} from "@/shared/work-item-labels";

/** 並んだ選択肢から選ぶ欄。原因のタスクと開始日時は、専用の中身を持つので、含まない。 */
export type ChoiceField = Exclude<
  ComposerField,
  "images" | "causedBy" | "startAfter"
>;

/** 欄の選択肢の1つ。 */
export type FieldChoice = {
  readonly key: string;
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  /** 選ぶと何が起きるかの1文。 */
  readonly note: string | undefined;
  /** 名前の左に置く印。 */
  readonly mark:
    { readonly product: string } | { readonly kind: WorkItemKind } | undefined;
  /** 選ぶ。いくつも選べる欄では、選んであれば外す。 */
  readonly choose: () => void;
};

/** 欄から開く面かメニューの中身。 */
export type FieldChoices = {
  /** いくつも選べるか。1つを選ぶ欄は、選んだら閉じる。 */
  readonly multiple: boolean;
  readonly choices: readonly FieldChoice[];
  /** 選べない理由など、選択肢の下に添える文。 */
  readonly note: readonly TextPart[] | undefined;
};

/** 「未定」の選択肢の鍵。名前ではないので、控えめな色で出す。 */
export const UNDECIDED_KEY = "";

// 書くと、実装の前に人の確認を待つ文書。
const DOCUMENT_NOTES = {
  requirements: "実装の前に要件を書いて、確認を待ちます",
  design: "実装の前に設計を書いて、確認を待ちます",
} as const;

const PLAIN_CHOICE = {
  disabled: false,
  note: undefined,
  mark: undefined,
} as const;

// プロダクトとリポジトリ。先頭に「未定」を置く。今の状態では変えられないときは、選べなくして、理由を添える。
function placementChoices(
  options: readonly Pick<FieldChoice, "key" | "label" | "mark">[],
  value: string | null,
  onChange: (value: string | null) => void,
  lockedNote: string | undefined,
): FieldChoices {
  const undecided = {
    key: UNDECIDED_KEY,
    label: UNDECIDED_TEXT,
    mark: undefined,
  };
  return {
    multiple: false,
    choices: [undecided, ...options].map((option) => ({
      ...option,
      checked: option.key === (value ?? UNDECIDED_KEY),
      disabled: lockedNote !== undefined,
      note: undefined,
      choose: () => onChange(option.key === UNDECIDED_KEY ? null : option.key),
    })),
    note: lockedNote === undefined ? undefined : [plain(lockedNote)],
  };
}

function flowChoices({
  values: { kind, pattern },
  factoryChoice,
  onPatternChange,
}: WorkItemInputs): readonly FieldChoice[] {
  const shown = shownPatternOf(kind, pattern);
  const written = documentChoiceOf(shown);
  const documents = GATE_DOCUMENT_NAMES.map((document) => ({
    ...PLAIN_CHOICE,
    key: document,
    label: PRE_IMPLEMENTATION_LABELS[document],
    checked: written[document],
    note: DOCUMENT_NOTES[document],
    choose: () => {
      const picked = withDocumentToggled(kind, shown, document);
      if (picked !== undefined) onPatternChange(picked);
    },
  }));
  if (factoryChoice === undefined) return documents;
  const { checked, pending, onChange } = factoryChoice;
  return [
    {
      ...PLAIN_CHOICE,
      key: "factory",
      label: FACTORY_CHOICE_LABEL,
      checked,
      // ファクトリーがもう選んだタスクでは、「着手の前に選びます」は当たらない。
      note: checked && !pending ? undefined : FACTORY_CHOICE_PENDING_TEXT,
      choose: () => onChange(!checked),
    },
    ...documents,
  ];
}

const CHOICES = {
  productId: ({ products, productId, onProductChange, placementLockedNote }) =>
    placementChoices(
      products.map(({ id, name }) => ({
        key: id,
        label: name,
        mark: { product: name },
      })),
      productId,
      onProductChange,
      placementLockedNote,
    ),
  repository: ({
    products,
    productId,
    repository,
    onRepositoryChange,
    placementLockedNote,
  }) =>
    placementChoices(
      repositoriesOf(productId, products).map((name) => ({
        key: name,
        label: name,
        mark: undefined,
      })),
      repository,
      onRepositoryChange,
      placementLockedNote,
    ),
  kind: ({ values, kindChoices, kindNote, onKindChange }) => ({
    multiple: false,
    choices: (kindChoices ?? []).map(({ kind, disabled }) => ({
      ...PLAIN_CHOICE,
      key: kind,
      label: KIND_LABELS[kind],
      checked: values.kind === kind,
      disabled,
      mark: { kind },
      choose: () => onKindChange(kind),
    })),
    note: kindNote,
  }),
  pattern: (inputs) => ({
    multiple: true,
    choices: flowChoices(inputs),
    note: undefined,
  }),
  recording: ({ values: { recording }, onRecordingChange }) => ({
    multiple: true,
    choices: [
      {
        ...PLAIN_CHOICE,
        key: "recording",
        label: FIELD_LABELS.recording,
        checked: recording,
        note: RECORDING_NOTE,
        choose: () => onRecordingChange(!recording),
      },
    ],
    note: undefined,
  }),
  docker: ({ dockerChoice }) => ({
    multiple: true,
    choices:
      dockerChoice === undefined
        ? []
        : [
            {
              ...PLAIN_CHOICE,
              key: "docker",
              label: FIELD_LABELS.docker,
              checked: dockerChoice.checked,
              note: DOCKER_NOTE,
              choose: () => dockerChoice.onChange(!dockerChoice.checked),
            },
          ],
    note: undefined,
  }),
} as const satisfies Record<
  ChoiceField,
  (inputs: WorkItemInputs) => FieldChoices
>;

/**
 * 札から選ぶ欄の、選択肢を作る。スマホの面と、ほかの幅のメニューが、同じものを描く。
 *
 * @param field 選ぶ欄。
 * @param inputs 入力の値と、それを変える関数。
 */
export function fieldChoicesOf(
  field: ChoiceField,
  inputs: WorkItemInputs,
): FieldChoices {
  return CHOICES[field](inputs);
}
