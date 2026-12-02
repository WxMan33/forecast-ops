# Production hotfix candidate (local commit, reproducible)

| | |
|---|---|
| Commit | `2c2bb7e63d6febcaa326627d8952c69f5ad07f95` |
| Parent (base) | `main` `d31997032d2b5dc6a1604f1d37680a741355b7aa` |
| Files | `assets/threats.js` (+49/−13), `threats.html` (+1/−1) |
| Diff SHA-256 (`git diff HEAD~1 HEAD \| sha256sum`) | `d8d21caba876c635c1cc8fa38e0de9699efbe35ced164d1055f5adc4ab16c992`, the same as `PROD-HOTFIX-main-5c15d94a.patch` |
| Local branch | `claude/thr01-hotfix-main`: **not pushed, no PR** |

The commit was made with a fixed identity and date, so anyone can recreate the identical SHA from this folder, even if the authoring container is gone:

```bash
git checkout --detach d31997032d2b5dc6a1604f1d37680a741355b7aa
git apply docs/threats/thr01b/PROD-HOTFIX-main-5c15d94a.patch
git add assets/threats.js threats.html
GIT_AUTHOR_NAME=Claude GIT_AUTHOR_EMAIL=noreply@anthropic.com GIT_COMMITTER_NAME=Claude GIT_COMMITTER_EMAIL=noreply@anthropic.com \
GIT_AUTHOR_DATE="2026-12-02T21:50:00+00:00" GIT_COMMITTER_DATE="2026-12-02T21:50:00+00:00" \
git -c commit.gpgsign=false commit -q -F docs/threats/thr01b/hotfix-commit-message.txt
git rev-parse HEAD   # 2c2bb7e63d6febcaa326627d8952c69f5ad07f95
```

Verified: an independent re-creation in a fresh worktree produced `2c2bb7e63d6febcaa326627d8952c69f5ad07f95`.

**Evidence:** WxMan33/heads-up#76 comment 7359113034 (unedited). On `d3199703` with this patch:
- false-clear check 34/34 (unpatched 8/34);
- the 4 Threat Map unit suites on `main` pass;
- the stamp check passes.

Note: this candidate is the B1/B2 rule only. The THR-01b fixes (national line, WPC rainfall, winter, fire list) are not in it.
