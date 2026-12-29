import { Link } from "@tanstack/react-router";

import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

/** 通知が出る場面の一覧(ドキュメントの「通知」)へのリンク。通知を入れるスイッチの行に添える。 */
export function NotificationTimingLink() {
  return (
    <Link
      to="/docs/$page"
      params={{ page: "notifications" }}
      hash="通知が出るとき"
      className={TEXT_LINK_CLASS_NAME}
    >
      どんなときに届くか
    </Link>
  );
}
