import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import type { FormErrors } from "@/client/features/work-items/lib/form-errors";
import type { KindChoice } from "@/client/features/work-items/lib/kind-availability";
import type { CauseChoice } from "@/client/features/work-items/lib/work-item-cause";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import type { TextPart } from "@/client/lib/text-parts";
import type { FlowPattern } from "@/shared/flow-pattern";

/** タスクの入力の値と、それを変える関数。窓の紙(`WorkItemPaper`)と、スマホの入力の画面(`WorkItemComposer`)と、札が受ける。 */
export type WorkItemInputs = {
  values: WorkItemFormValues;
  errors: FormErrors;
  elements: FormElements;
  session: number;
  products: readonly ProductOption[];
  productId: string | null;
  onProductChange: (productId: string | null) => void;
  repository: string | null;
  onRepositoryChange: (repository: string | null) => void;
  /** 保存したタスクが、選んだリポジトリを外されて、使うリポジトリが決まらないか。リポジトリが1つのプロダクトでも、欄を出す。 */
  needsRepositoryChoice?: boolean;
  /** プロダクトとリポジトリを、タスクの今の状態では変えられないときの理由。あれば2つの欄を押せない見た目にし、理由を下に添える。 */
  placementLockedNote?: string | undefined;
  /**
   * タイトルと説明を、タスクの今の状態では変えられないときの理由。
   * あれば、タイトルを読むだけの欄にして、理由を下に添える。説明の欄は出さない。
   */
  questionLockedNote?: string | undefined;
  /** 種別の選択欄に並べる種別。null なら、選べない値として出す(編集の初期設定のタスク)。 */
  kindChoices: readonly KindChoice[] | null;
  /** 種別を絞っている理由の文。あれば、選択欄の下に1文だけ出し、選択欄と結ぶ。 */
  kindNote?: readonly TextPart[] | undefined;
  onTitleChange: (title: string) => void;
  onKindChange: (kind: string) => void;
  /** パターンを、タスクの今の状態では変えられないか。変えられなければ、欄を出さない。 */
  patternLocked?: boolean;
  /** パターンを選んだときに呼ぶ。 */
  onPatternChange: (pattern: FlowPattern) => void;
  /**
   * 「ファクトリーに任せる」の状態と、入れ替えたときに呼ぶ関数。流れの欄に置く。置かないタスク(着手した後のタスクなど)は省く。
   * `pending` は、ファクトリーがまだ選んでいないか。真の間、チェックボックスの下に、短い添え書きを出す。
   */
  factoryChoice?:
    | {
        readonly checked: boolean;
        readonly onChange: (checked: boolean) => void;
        readonly pending: boolean;
      }
    | undefined;
  /** 「Docker を使う」の状態と、入れ替えたときに呼ぶ関数。初期設定の追加だけが渡し、渡せば欄を出す。 */
  dockerChoice?:
    | {
        readonly checked: boolean;
        readonly onChange: (checked: boolean) => void;
      }
    | undefined;
  /** 原因のタスクを選んだときに呼ぶ。「なし」を選んだときは null を渡す。 */
  onCausedByChange: (cause: CauseChoice | null) => void;
  /** 編集しているタスクの ID。原因の候補から除く。追加のときは undefined。 */
  causedByOwnerId?: string | undefined;
  onDescriptionChange: (description: string) => void;
  /** 説明のプレビューに出す文を、入力から作る関数。なければ、入力をそのまま出す。 */
  previewOf?: ((description: string) => string) | undefined;
  /** 「録画を残す」の欄を出すか。出さない間も、`values.recording` は変えない。 */
  showsRecording: boolean;
  /** 「録画を残す」を入れ替えたときに呼ぶ。 */
  onRecordingChange: (recording: boolean) => void;
  /** 開始日時を、タスクの今の状態では変えられないか。変えられなければ、欄を出さない。 */
  startAfterLocked?: boolean;
  /** 開始日時を変えたときに呼ぶ。消したときは、空の文字列を渡す。 */
  onStartAfterChange: (startAfter: string) => void;
};
