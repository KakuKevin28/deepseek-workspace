// 自检：套件决策逻辑。用 node:test 跑，node scripts/tests/suite-plan.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSnapshotOptional, planSuite } from '../lib/suite-plan.mjs';

test('入口在就照常运行', () => {
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: true, hasGit: true, declared: false }), { action: 'run' });
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: true, hasGit: false, declared: true }), { action: 'run' });
});

test('未声明缺失：无论有没有 Git 都失败', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, hasGit: false, declared: false }), { action: 'fail' });
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, hasGit: true, declared: false }), { action: 'fail' });
});

test('声明过 + 无 Git + 目录整体缺失：视为审查快照裁剪，跳过', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, hasGit: false, declared: true }), {
    action: 'skip',
    reason: 'snapshot',
  });
});

test('声明过但目录还在、只是入口没了：这是误删，判失败', () => {
  assert.deepEqual(planSuite({ directoryExists: true, entryExists: false, hasGit: false, declared: true }), { action: 'fail' });
});

test('声明过但有 Git 元数据：不是快照，判失败', () => {
  assert.deepEqual(planSuite({ directoryExists: false, entryExists: false, hasGit: true, declared: true }), { action: 'fail' });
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