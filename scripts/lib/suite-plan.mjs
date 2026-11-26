// 决定一个登记套件本轮怎么处理，供 scripts/verify.mjs 与自检用例共用。
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
// 背景：dev_team 的审查快照由 bridge 的 workspaceDigest 生成，只复制 Git 可见文件（git ls-files），
// 因此被 .gitignore 排除的子项目目录在快照里整体缺失。
// 「是不是快照」不靠猜：bridge 用 mkdtemp(join(tmpdir(), 'dsh-dev-team-verify-')) 建副本目录
// （bridge.mjs:385），目录名带固定前缀，由快照生成端提供，普通源码副本不会有这种名字。
// 跳过必须同时满足三个条件：整个目录不在、确实在 bridge 的审查快照目录里、且该套件在
// scripts/snapshot-optional.json 里被显式声明为「可因快照裁剪而缺失」。
// 目录在而入口文件没了，说明是真删了，一律判失败。
export function planSuite({ directoryExists, entryExists, snapshot, declared }) {
  if (entryExists) return { action: 'run' };
  if (!directoryExists && snapshot && declared) return { action: 'skip', reason: 'snapshot' };
  return { action: 'fail' };
}

// 判断当前工作副本是不是 bridge 生成的审查快照目录。
// 三条同时成立才算：目录名带 bridge 的固定前缀、没有 .git、且位于系统临时目录之下。
// 位置也是 bridge 写死的契约（mkdtemp(join(tmpdir(), ...))）：源码副本放在别处，
// 所以「换个目录名空跑门禁」在这里就断了。三条都只是外部特征，真要传显式上下文得改 bridge 本身。
export function isSnapshotDirectory(directory, { hasGit = false, tempRoot = tmpdir() } = {}) {
  if (typeof directory !== 'string' || hasGit) return false;
  if (!basename(directory).startsWith('dsh-dev-team-verify-')) return false;
  const offset = relative(resolve(tempRoot), resolve(directory));
  return offset !== '' && !offset.startsWith('..') && !isAbsolute(offset);
}

// 读声明清单，格式 {"suites": ["dsh-workflow-sample"]}；文件缺失或损坏时返回空集（等于谁都不许跳）。
// 逐项必须是字符串：`[["x"]]` 这类畸形清单若走 String() 会被悄悄转成合法名字，等于放行跳过。
export function parseSnapshotOptional(text) {
  const { suites } = JSON.parse(text.replace(/^\uFEFF/u, ''));
  if (!Array.isArray(suites)) throw new Error('suites 必须是数组');
  suites.forEach((item, index) => {
    if (typeof item !== 'string' || item.trim() === '') throw new Error('suites[' + index + '] 必须是非空字符串');
  });
  return new Set(suites);
}