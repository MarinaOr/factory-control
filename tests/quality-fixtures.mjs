// QL-1: invented test audits and code reviews for the demo products, in the shapes real ones take (quality-shapes):
// free-text audits with several rounds, "FAIL reasons" summary bullets, severities as words or ### headings, numbered
// review rounds, resolution bullets (resolved / closed / addressed by design / fixed), and the new one-line format
// `**A-1 — major — Category: … — owner: …** — path:line` (Factory PR #14). Shared by the unit tests and the e2e.

// Tidy Tasks STORY-002: test audit, FAIL then PASS (old free-text format).
export const TT_AUDIT_2 = `# Test audit STORY-002 — Verdict: FAIL (round 1)

Auditor: test-auditor · Date: 2026-12-14 · Branch: \`claude/kind-ritchie\`
Gate log: all gates green, mutation 88.50 % overall.

FAIL reasons:
- **F-1 (major):** the sharing tests cannot fail: the invite check is never awaited.
- **F-2:** a surviving mutant in \`src/share.ts\`.

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-002-1 | \`tests/share.test.ts\` (3) | FAIL (F-1) | The invite is not awaited. |
| AC-002-2 | \`tests/share.test.ts\` (2) | PASS | |
| AC-002-3 | \`tests/invite.test.ts\` (4) | PASS | |

## Findings

**F-1 — severity: High (blocking) — owner: test-engineer**
- Where: \`tests/share.test.ts:40\`.
- Problem: the invite promise is never awaited, so a broken invite still passes.

**F-2 — Major — owners: test-engineer (contract case), developer (unit case)**
\`src/share.ts:12\`. The mutant \`>\` → \`>=\` on the member limit survives the whole suite.

**F-3 — severity: Low — owner: architect**
- Where: \`docs/architecture.md:30\`.
- Problem: where the sharing code ends and the list code starts is not written down.

**F-4 — Nit — owner: developer**
\`tests/share.test.ts:10\`. The test name promises an order it does not check.

## Mutation summary
- Stryker: **88.50 %**, 120 mutants, 106 killed.

---

# Test audit STORY-002 round 2 — Verdict: PASS

Gate log: all gates green, mutation 95.13 % overall.

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-002-1 | \`tests/share.test.ts\` (4) | PASS | F-1 resolved. |
| AC-002-2 | \`tests/share.test.ts\` (2) | PASS | |
| AC-002-3 | \`tests/invite.test.ts\` (4) | PASS | |

## Round-1 findings
- **F-1 resolved.** The invite is awaited now, and a broken invite fails the test.
- **F-2, closed.** The member-limit mutant is killed.
- **F-4: addressed by design.** The order is no longer part of the contract.
`;

// Tidy Tasks STORY-002: code review, CHANGES then APPROVE (### severity headings, a status table in round 2).
export const TT_REVIEW_2 = `# Review STORY-002 — Verdict: CHANGES

Reviewed: \`git diff a1..b2 -- apps/tidy-tasks\`.

## Findings

### Blocker
None.

### Major

**M-1 — the invite link can be guessed, so anyone can join a list**
\`src/share.ts:20\`. The invite id is a counter: a security hole, since anyone can try the next number.
Fix: use a random id.

### Minor

**m-1 — An empty list name makes the share screen crash**
\`src/ui/share.tsx:8\`. Guard the name before building the title.

**m-2 — The README still describes the old sharing flow**
\`README.md:5\`. It is out of date since the invite change.

### Nit

**n-1** \`src/ui/share.tsx:30\` — the button label says "Go" where it should say "Share the list".

---

# Review STORY-002 round 2 — Verdict: APPROVE

## Round-1 findings
| ID | Status | Evidence |
|---|---|---|
| M-1 | **Closed** | Random ids now. |

## New findings
None.
`;

// Tidy Tasks STORY-001: both checks passed in their first round.
export const TT_AUDIT_1 = `# Test audit STORY-001 — Verdict: PASS

Gate log: all gates green, mutation 100.00 %.

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-001-1 | \`tests/add.test.ts\` (3) | PASS | |
| AC-001-2 | \`tests/due.test.ts\` (2) | PASS | |

## Findings
None.
`;
export const TT_REVIEW_1 = `# Review STORY-001 — Verdict: APPROVE

## Findings

### Nit
**n-1 — nit — the save button has no visible focus ring** — \`src/ui/add.tsx:12\`. Add one.
`;

// Budget Buddy STORY-001: the new format. The audit passes in round 2; the review asks for changes.
export const BB_AUDIT_1 = `# Test audit STORY-001 — Verdict: FAIL (round 1)

Gate log: mutation 72 %.

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-001-1 | \`tests/split.test.ts\` (2) | PASS | |
| AC-001-2 | \`tests/split.test.ts\` (1) | FAIL (A-1) | |

## Findings

**A-1 — major — Category: Weak or missing tests — owner: test-engineer** — tests/split.test.ts:18
The rounding test compares two constants, so it cannot fail. Compare real amounts instead.

**A-2 — minor — Category: Correctness — owner: developer** — src/split.ts:4
A bill of 0.00 is accepted. Refuse it.

---

# Test audit STORY-001 round 2 — Verdict: PASS

Gate log: mutation summary: 140 mutants, 128 killed, score 91.5 %.

| AC | Tests | Verdict | Notes |
|---|---|---|---|
| AC-001-1 | \`tests/split.test.ts\` (2) | PASS | |
| AC-001-2 | \`tests/split.test.ts\` (3) | PASS | |

## Round-1 findings
- **A-1 fixed.** The rounding test now checks real amounts.
`;
export const BB_REVIEW_1 = `# Review STORY-001 — Verdict: CHANGES

**R-1 — blocker — Category: Correctness — owner: developer** — src/split.ts:40
Splitting 10.00 between three people loses a cent; this is not a security issue.

**R-2 — nit — Category: Maintainability — owner: developer** — src/split.ts:60
Two helpers do the same rounding.
`;

// QQ-R2-1 / QQ-R2-5: Tidy Tasks STORY-003, a code review whose round-1 findings are a numbered list with the severity
// first in the bold part (a real shape), fixed in round 2 by a status table whose first cell is "<n> <title>". Round 2
// ends with a closing line that names "security", which must not leak into the last finding.
export const TT_REVIEW_3 = `# Review STORY-003 — Verdict: CHANGES

Scope: \`git diff 1a2b3c4..5d6e7f8 -- apps/tidy-tasks\`. Gates reported green; not re-run here.

## Checks run
1. **Unit tests:** 48 pass.
2. **Lint:** clean.

## Findings

### Blocker
None.

### Major
None.

### Minor
1. **minor — \`src/share/link.ts:18-22\`, share links sign the visitor in.** A share link carries the sender's session,
   so anyone who opens a forwarded link acts as the sender. That is a security hole (login forgery) once accounts exist.
   Fix: send a one-time invite code instead, at the latest in STORY-006.
2. **minor — \`docs/architecture.md:40\`, the invites table is not in the data model.** Later stories will miss it.
   - ASSUMPTION: invites expire after 7 days.
   - Fix (architect): add the table to the data model.

### Nit
3. **nit — \`src/ui/empty-list.tsx:12\`, the empty list gives no hint.** A new user sees a blank page. Consider one
   short line that says how to add a task.
4. **nit — \`.github/workflows/ci.yml\`, the browser is downloaded on every run.** Consider caching it.

---

# Round 2 — Verdict: APPROVE

Scope: \`git diff 5d6e7f8..9a8b7c6 -- apps/tidy-tasks\`.

## Round-1 findings
| # | Status | Notes |
|---|---|---|
| 1 share links | **Fixed** | Invite codes replace the session in the link. |
| 2 invites table | **Fixed (docs)** | architecture.md lists it. |
| 3 empty-list hint | Open (nit, optional) | Not addressed. Fine to leave. |

## New findings (round 2)

### Nit
- **R2-1 nit — \`src/ui/empty-list.tsx:14\`, the hint has too little contrast.** Grey on grey is 3.1:1. Suggested
  fix: use the mute colour.

No security, architecture or correctness regressions found. The new code adds no dependencies or secrets.
`;
