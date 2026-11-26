// 自检：套件决策逻辑。用 node:test 跑，node scripts/tests/suite-plan.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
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

test('快照目录判定：只认 bridge 的固定前缀，且必须没有 .git', () => {
  assert.equal(isSnapshotDirectory('dsh-dev-team-verify-abc123'), true);
  assert.equal(isSnapshotDirectory('dsh-dev-team-verify-abc123', { hasGit: false }), true);
  assert.equal(isSnapshotDirectory('dsh-dev-team-verify-abc123', { hasGit: true }), false);
  assert.equal(isSnapshotDirectory('verify-behavior-abc123'), false);
  assert.equal(isSnapshotDirectory('verify-behavior-abc123', { hasGit: false }), false);
  assert.equal(isSnapshotDirectory('deepseek'), false);
  assert.equal(isSnapshotDirectory(''), false);
  assert.equal(isSnapshotDirectory(undefined), false);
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