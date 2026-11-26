// 入口级行为自检：把 scripts/verify.mjs 复制进临时项目，用 VERIFY_SUITES_JSON 注入一个假套件，
// 断言四种目录状态下验收入口的实际输出与退出码。node scripts/tests/snapshot-behavior.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = dirname(dirname(fileURLToPath(import.meta.url)));
const SUITE = [{ dir: 'demo', args: ['tests/entry.mjs'], label: '演示套件' }];

// 造一个只含验收入口的最小项目；cases 决定目录与声明清单的状态。
function makeProject({ declared = [], withDirectory = false, withEntry = false, withGit = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'verify-behavior-'));
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true });
  copyFileSync(join(SCRIPTS, 'verify.mjs'), join(root, 'scripts', 'verify.mjs'));
  copyFileSync(join(SCRIPTS, 'lib', 'suite-plan.mjs'), join(root, 'scripts', 'lib', 'suite-plan.mjs'));
  writeFileSync(join(root, 'scripts', 'snapshot-optional.json'), JSON.stringify({ suites: declared }));
  if (withGit) mkdirSync(join(root, '.git'));
  if (withDirectory) {
    mkdirSync(join(root, 'demo', 'tests'), { recursive: true });
    if (withEntry) writeFileSync(join(root, 'demo', 'tests', 'entry.mjs'), 'process.exit(0);\n');
  }
  return root;
}

function runQuick(root) {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'verify.mjs'), '--quick'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, VERIFY_SUITES_JSON: JSON.stringify(SUITE) },
  });
  return { code: result.status, output: String(result.stdout) + String(result.stderr) };
}

function check(options) {
  const root = makeProject(options);
  try {
    return runQuick(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('未声明的缺失套件：报 FAIL 并退出 1', () => {
  const { code, output } = check({ declared: [] });
  assert.equal(code, 1, output);
  assert.match(output, /FAIL\s+演示套件：找不到 demo\/tests\/entry\.mjs/u);
});

test('已声明 + 无 Git + 目录缺失：打印 SKIP 并退出 0', () => {
  const { code, output } = check({ declared: ['demo'] });
  assert.equal(code, 0, output);
  assert.match(output, /SKIP\s+演示套件：候选快照未包含 demo/u);
});

test('声明过但目录还在、入口被删：报 FAIL 并退出 1', () => {
  const { code, output } = check({ declared: ['demo'], withDirectory: true });
  assert.equal(code, 1, output);
  assert.match(output, /FAIL\s+演示套件：找不到 demo\/tests\/entry\.mjs/u);
});

test('声明过但有 Git 元数据（不是快照）：报 FAIL 并退出 1', () => {
  const { code, output } = check({ declared: ['demo'], withGit: true });
  assert.equal(code, 1, output);
  assert.match(output, /FAIL\s+演示套件：找不到 demo\/tests\/entry\.mjs/u);
});

test('入口存在：正常执行并通过', () => {
  const { code, output } = check({ declared: [], withDirectory: true, withEntry: true });
  assert.equal(code, 0, output);
  assert.match(output, /PASS\s+演示套件/u);
});