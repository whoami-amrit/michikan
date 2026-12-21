#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
GEMINI_DIR="${HOME}/.gemini"
HOOKS_DIR="${GEMINI_DIR}/config/hooks"

mkdir -p "${HOOKS_DIR}" "${REPO_ROOT}/.agents"

cat <<'EOF' > "${GEMINI_DIR}/AGENTS.md"
# Global Engineering Rules

## Code Hygiene (Zero-Doc, Lean TypeScript)
- Zero narration comments and zero docblocks. Express intent through clear naming and types.
- Edit existing files before creating new ones. Justify any new file before writing it.
- Do not create markdown docs, plans, or specs inside Git repositories.
- Validate external data at I/O boundaries with schemas or type guards; never launder types with `as unknown as T`.
- Do not catch exceptions in domain modules; let errors propagate to boundary handlers.
- Never weaken or bypass linter, typecheck, or Knip configs (`eslint.config.*`, `knip.json`, `tsconfig*.json`).

## Testing Discipline
- Never edit an existing failing test on unchanged behavior to make CI green. Update tests only when the user request intentionally changes that behavior; otherwise stop and explain why the check fails.
- Assert concrete values (`toBe`, `toStrictEqual`, `toEqual`); avoid vacuous matchers (`toBeDefined`, `toBeTruthy`, `toBeFalsy`) and snapshots.
- Do not mock relative internal modules; mock only external I/O boundaries.

## Verification & Workflow
- Run the repository verification commands before finishing:
  - `pnpm check:types`
  - `pnpm lint:root`
  - `pnpm check:cycles`
  - `pnpm check:unused`
  - `pnpm --filter api test` (when `apps/api` is touched)
- Keep diffs focused and small (<= 8 files, <= 350 net added lines per task).
- Circuit breaker: after 2-3 failed fix rounds on the same error, stop and report the root cause instead of churning.
EOF

cat <<'EOF' > "${HOOKS_DIR}/pre-write-guard.mjs"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_NEW_UNTRACKED_FILES = 2;
const PROTECTED_CONFIG_PATTERNS = [/^eslint\.config\./, /^knip\.json/, /^tsconfig.*\.json$/];
const TEST_FILE_PATTERN = /\.(spec|test)\.(ts|tsx|js|jsx)$/;
const DOC_FILE_PATTERN = /(\.md$|^docs\/|^(PLAN|SPEC)[^/]*$)/i;

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function getGitRoot(dir) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function countUntrackedFiles(gitRoot) {
  const output = execFileSync('git', ['status', '--porcelain'], { cwd: gitRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return output.split('\n').filter((line) => line.startsWith('?? ')).length;
}

function main() {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (!raw) {
    emit({ decision: 'deny', reason: 'Empty PreToolUse hook payload (fail-closed).' });
    return;
  }
  const input = JSON.parse(raw);
  const toolName = input?.toolCall?.name ?? '';
  const targetPath = input?.toolCall?.args?.Path;
  if (!targetPath || typeof targetPath !== 'string') {
    emit({ decision: 'allow' });
    return;
  }
  const resolvedTarget = path.resolve(targetPath);
  const baseDir = input?.cwd || input?.workspacePaths?.[0] || path.dirname(resolvedTarget);
  const gitRoot = getGitRoot(baseDir);
  if (!gitRoot || !resolvedTarget.startsWith(`${gitRoot}${path.sep}`)) {
    emit({ decision: 'allow' });
    return;
  }
  const relPath = path.relative(gitRoot, resolvedTarget).split(path.sep).join('/');
  const baseName = path.basename(relPath);
  const exists = fs.existsSync(resolvedTarget);
  if (!relPath.startsWith('.agents/') && DOC_FILE_PATTERN.test(relPath) && !exists) {
    emit({ decision: 'deny', reason: `Zero-doc policy: creating markdown or spec file (${relPath}) inside the Git workspace is prohibited.` });
    return;
  }
  if (PROTECTED_CONFIG_PATTERNS.some((pattern) => pattern.test(baseName))) {
    emit({ decision: 'force_ask', reason: `Editing protected quality-gate config (${relPath}) requires explicit user approval.` });
    return;
  }
  if (exists && TEST_FILE_PATTERN.test(relPath)) {
    emit({ decision: 'force_ask', reason: `Editing existing test file (${relPath}) requires explicit user approval. Confirm behavior intentionally changed.` });
    return;
  }
  if (toolName === 'write_file' && !exists && !relPath.startsWith('.agents/')) {
    const untrackedCount = countUntrackedFiles(gitRoot);
    if (untrackedCount >= MAX_NEW_UNTRACKED_FILES) {
      emit({ decision: 'deny', reason: `New-file cap reached (${untrackedCount} untracked files, limit ${MAX_NEW_UNTRACKED_FILES}). Edit existing files instead of creating ${relPath}.` });
      return;
    }
    emit({ decision: 'force_ask', reason: `Creating new file (${relPath}). Justify why an existing file cannot be edited.` });
    return;
  }
  emit({ decision: 'allow' });
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  emit({ decision: 'deny', reason: `PreToolUse guard failed closed: ${message}` });
}
EOF

cat <<'EOF' > "${HOOKS_DIR}/post-write-lint.mjs"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function main() {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (!raw) {
    emit({});
    return;
  }
  const input = JSON.parse(raw);
  const targetPath = input?.toolCall?.args?.Path;
  if (!targetPath || typeof targetPath !== 'string' || !/\.(ts|tsx)$/.test(targetPath)) {
    emit({});
    return;
  }
  const resolvedTarget = path.resolve(targetPath);
  if (!fs.existsSync(resolvedTarget)) {
    emit({});
    return;
  }
  const cwd = input?.cwd || input?.workspacePaths?.[0] || process.cwd();
  try {
    execFileSync('npx', ['prettier', '--write', resolvedTarget], { cwd, stdio: 'ignore', timeout: 8000 });
  } catch {
    void 0;
  }
  try {
    execFileSync('npx', ['eslint', '--max-warnings=0', resolvedTarget], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
    emit({});
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const output = [stdout, stderr].filter(Boolean).join('\n').split('\n').slice(-25).join('\n');
    emit({ overwriteResult: `File saved, but ESLint reported errors on ${path.relative(cwd, resolvedTarget)}:\n${output}` });
  }
}

try {
  main();
} catch {
  emit({});
}
EOF

cat <<'EOF' > "${HOOKS_DIR}/stop-verify-gate.mjs"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_FILES = 8;
const MAX_ADDED_LINES = 350;

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function runCommand(cmd, args, cwd, timeoutMs = 45000) {
  try {
    execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
    return { ok: true, output: '' };
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const tail = [stdout, stderr].filter(Boolean).join('\n').split('\n').slice(-25).join('\n');
    return { ok: false, output: tail || (error instanceof Error ? error.message : String(error)) };
  }
}

function getDiffStats(cwd) {
  const status = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  if (status.length === 0) {
    return { dirty: false, fileCount: 0, addedLines: 0 };
  }
  const numstat = execFileSync('git', ['diff', '--numstat', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  let addedLines = 0;
  for (const line of numstat) {
    const [added] = line.split('\t');
    const parsed = Number.parseInt(added, 10);
    if (Number.isFinite(parsed)) {
      addedLines += parsed;
    }
  }
  for (const entry of status) {
    if (!entry.startsWith('?? ')) {
      continue;
    }
    const rel = entry.slice(3).trim();
    const full = path.join(cwd, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      addedLines += fs.readFileSync(full, 'utf8').split('\n').length;
    }
  }
  return { dirty: true, fileCount: status.length, addedLines };
}

function main() {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (!raw) {
    emit({});
    return;
  }
  const input = JSON.parse(raw);
  if ((input?.executionNum ?? 0) >= 2 || input?.continuationActive) {
    emit({});
    return;
  }
  if (input?.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
    emit({});
    return;
  }
  const cwd = input?.cwd || input?.workspacePaths?.[0] || process.cwd();
  let stats;
  try {
    stats = getDiffStats(cwd);
  } catch {
    emit({});
    return;
  }
  if (!stats.dirty) {
    emit({});
    return;
  }
  if (stats.fileCount > MAX_FILES || stats.addedLines > MAX_ADDED_LINES) {
    emit({
      decision: 'continue',
      reason: `Diff exceeds review budget (${stats.fileCount} files / limit ${MAX_FILES}, ${stats.addedLines} added lines / limit ${MAX_ADDED_LINES}). Inline redundant helpers or narrow scope.`,
    });
    return;
  }
  const checks = [
    ['pnpm', ['check:types']],
    ['pnpm', ['lint:root']],
    ['pnpm', ['check:cycles']],
    ['pnpm', ['check:unused']],
  ];
  for (const [cmd, args] of checks) {
    const res = runCommand(cmd, args, cwd);
    if (!res.ok) {
      emit({
        decision: 'continue',
        reason: `Verification failed (${cmd} ${args.join(' ')}):\n${res.output}`,
      });
      return;
    }
  }
  emit({});
}

try {
  main();
} catch {
  emit({});
}
EOF

node -e '
const fs = require("node:fs");
const hooksPath = process.argv[1];
const existing = fs.existsSync(hooksPath) ? JSON.parse(fs.readFileSync(hooksPath, "utf8")) : {};
existing["lean-ts-guard"] = {
  PreToolUse: [{ matcher: "write_file|edit_file", hooks: [{ type: "command", command: "node ~/.gemini/config/hooks/pre-write-guard.mjs", timeout: 10 }] }],
  PostToolUse: [{ matcher: "write_file|edit_file", hooks: [{ type: "command", command: "node ~/.gemini/config/hooks/post-write-lint.mjs", timeout: 20 }] }],
  Stop: [{ hooks: [{ type: "command", command: "node ~/.gemini/config/hooks/stop-verify-gate.mjs", timeout: 120 }] }]
};
fs.writeFileSync(hooksPath, `${JSON.stringify(existing, null, 2)}\n`);
' "${REPO_ROOT}/.agents/hooks.json"

EXCLUDE_FILE="${REPO_ROOT}/.git/info/exclude"
if ! grep -qxF '.agents/' "${EXCLUDE_FILE}" 2>/dev/null; then
  printf '\n.agents/\n' >> "${EXCLUDE_FILE}"
fi

echo "Antigravity setup complete:"
echo "  - ${GEMINI_DIR}/AGENTS.md"
echo "  - ${HOOKS_DIR}/{pre-write-guard,post-write-lint,stop-verify-gate}.mjs"
echo "  - ${REPO_ROOT}/.agents/hooks.json"
echo "  - ${EXCLUDE_FILE} (.agents/)"
echo "Restart Antigravity if it is currently running."
