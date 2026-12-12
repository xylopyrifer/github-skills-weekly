# Custom tag review / 自定义标签审核

Custom tags can appear publicly before review. Reviewers use repository evidence after verifying that data collection succeeded.

自定义标签可在审核前公开展示。维护者确认采集成功后，依据项目资料审核待处理标签。

## Review workflow / 审核流程

1. Sync label submissions from GitHub Issues with `scripts/community-tags.mjs` and a configured `GITHUB_TOKEN`.
2. Generate the review queue: `node scripts/review-tags.mjs prepare .codex/tag-review-queue.json`.
3. Review each candidate against the repository’s README and relevant SKILL.md. Accept tags supported by the feature evidence or the vote threshold below. Defer if evidence is unavailable and the vote threshold is not met.
4. Record the queue fingerprint and a decision for each candidate: `repository`, `tag_id`, `status` (accepted, rejected, or deferred), `reason`, and `sources`.
5. Apply the decisions: `node scripts/review-tags.mjs apply .codex/tag-review-decisions.json`. A changed queue requires a fresh review. Run tests and build before publishing the changed data.

审核采纳的标签独立于原始投票，撤回投票不会移除已采纳的标签。拒绝的标签会隐藏，不会删除原始 Issue。

## Vote threshold / 投票门槛

The threshold is `max(5, floor(estimated visitors / 3) + 1)`. The estimate sums daily unique visitors to this repository over the previous complete UTC week. It is not website traffic and may count the same visitor on multiple days. Count distinct accounts with an active latest submission updated in that week. If traffic data is unavailable or incomplete, review by content only.

## Editorial overrides / 人工修订

Use `config/tag-overrides.json` to add or remove capability tags without changing collected data. Use lowercase repository names and valid taxonomy IDs, and record the review date, rationale, and sources. Keep project lifecycle metadata in `config/editorial.json`.
