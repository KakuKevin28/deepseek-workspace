// 入口级行为自检：把 scripts/verify.mjs 复制进临时项目，用受版本控制的 scripts/suites.json
// 登记一个假套件，断言验收入口在四种目录状态下的实际输出与退出码。
// node scripts/tests/snapshot-behavior.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = dirname(dirname(fileURLToPath(import.meta.url)));
const SUITE = [{ dir: 'demo', args: ['tests/entry.mjs'], label: '演示套件' }];

// 造一个只含验收入口的最小项目；options 决定目录、声明清单与套件清单的状态。
function makeProject({ declared = [], withDirectory = false, withEntry = false, withGit = false, suites = { quick: SUITE, full: SUITE } } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'verify-behavior-'));
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true });
  copyFileSync(join(SCRIPTS, 'verify.mjs'), join(root, 'scripts', 'verify.mjs'));
  copyFileSync(join(SCRIPTS, 'lib', 'suite-plan.mjs'), join(root, 'scripts', 'lib', 'suite-plan.mjs'));
  writeFileSync(join(root, 'scripts', 'snapshot-optional.json'), JSON.stringify({ suites: declared }));
  writeFileSync(join(root, 'scripts', 'suites.json'), JSON.stringify(suites));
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

test('套件清单被清空：报 FAIL 并退出 1，不允许零套件通过', () => {
  const { code, output } = check({ declared: ['demo'], suites: { quick: [], full: [] } });
  assert.equal(code, 1, output);
  assert.match(output, /FAIL\s+套件清单 scripts\/suites\.json/u);
});

test('套件清单缺字段：报 FAIL 并退出 1', () => {
  const { code, output } = check({ declared: ['demo'], suites: { quick: [{ dir: 'demo', args: ['tests/entry.mjs'] }], full: SUITE } });
  assert.equal(code, 1, output);
  assert.match(output, /FAIL\s+套件清单 scripts\/suites\.json：quick\[0\]\.label 必须是非空字符串/u);
});