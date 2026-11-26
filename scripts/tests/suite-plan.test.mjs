// 自检：套件决策逻辑。用 node:test 跑，node scripts/tests/suite-plan.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSnapshotDirectory, parseSnapshotOptional, planSuite } from '../lib/suite-plan.mjs';

test('入口在就照常运行', () => {
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: true, snapshot: true, declared: false }), { action: 'run' });
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: true, snapshot: false, declared: true }), { action: 'run' });
});

test('未声明缺失：无论在不在快照里都失败', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, snapshot: false, declared: false }), { action: 'fail' });
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, snapshot: true, declared: false }), { action: 'fail' });
});

test('声明过 + 确认是快照目录 + 目录整体缺失：视为裁剪，跳过', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, snapshot: true, declared: true }), {
    action: 'skip',
    reason: 'snapshot',
  });
});

test('声明过但目录还在、只是入口没了：这是误删，判失败', () => {
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: false, snapshot: true, declared: true }), { action: 'fail' });
});

test('声明过但不是快照目录：普通源码副本缺失套件也要失败', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, snapshot: false, declared: true }), { action: 'fail' });
});

test('快照目录判定：前缀、无 .git、位于系统临时目录，三条都要满足', () => {
  const tempRoot = join(tmpdir(), 'verify-snapshot-fixture');
  assert.equal(isSnapshotDirectory(join(tempRoot, 'dsh-dev-team-verify-abc123'), { tempRoot }), true);
  assert.equal(isSnapshotDirectory(join(tempRoot, 'dsh-dev-team-verify-abc123'), { hasGit: true, tempRoot }), false);
  assert.equal(isSnapshotDirectory(join(tempRoot, '..', 'dsh-dev-team-verify-abc123'), { tempRoot }), false);
  assert.equal(isSnapshotDirectory(join(tempRoot, 'verify-behavior-abc123'), { tempRoot }), false);
  assert.equal(isSnapshotDirectory(tempRoot, { tempRoot }), false);
  assert.equal(isSnapshotDirectory('', { tempRoot }), false);
  assert.equal(isSnapshotDirectory(undefined, { tempRoot }), false);
});

test('声明清单解析：容 BOM，格式不对就抛错', () => {
  assert.deepEqual([...parseSnapshotOptional('\uFEFF{"suites": ["a", "b"]}')], ['a', 'b']);
  assert.throws(() => parseSnapshotOptional('{"suites": "a"}'), /suites/u);
});

test('声明清单逐项校验：非字符串和空字符串都不能授权跳过', () => {
  assert.throws(() => parseSnapshotOptional('{"suites": [["a"]]}'), /suites\[0\]/u);
  assert.throws(() => parseSnapshotOptional('{"suites": [""]}'), /suites\[0\]/u);
  assert.throws(() => parseSnapshotOptional('{"suites": [1]}'), /suites\[0\]/u);
  assert.throws(() => parseSnapshotOptional('{}'), /suites/u);
});