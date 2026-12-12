-- 返信とレビューを GitHub に書くときの、本文を止める決まりを3つ(外を指す URL、画面で打った依頼の文の写し、コメントで動くワークフロー)なくした。
-- 状態と理由の列には CHECK がなく、読み戻すときに、知らない値を弾く。なくした値を持つ行を、読めるように書き換える。
-- 枠だけを書いた返信(`posted_frame_only`)は、コメントを書いてあるので、`posted` にする。
UPDATE `github_posts` SET `state` = 'posted', `reason` = NULL WHERE `state` = 'posted_frame_only';--> statement-breakpoint
-- 止めた理由がなくなった返信は、止めたまま、理由だけを消す。
UPDATE `github_posts` SET `reason` = NULL WHERE `state` = 'held' AND `reason` IN ('url', 'copied_text');--> statement-breakpoint
-- 枠だけを書いたレビューの、書いた理由を消す。書いた状態は、変えない。
UPDATE `pull_request_review_posts` SET `reason` = NULL WHERE `reason` IN ('comment_workflow', 'workflow_unreadable');--> statement-breakpoint
-- 止めた理由がなくなったレビューは、止めたまま、理由だけを消す。
UPDATE `pull_request_review_posts` SET `reason` = NULL WHERE `state` = 'held' AND `reason` = 'url';
