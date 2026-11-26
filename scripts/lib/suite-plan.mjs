// 决定一个登记套件本轮怎么处理，供 scripts/verify.mjs 与自检用例共用。
// 背景：dev_team 的审查快照由 bridge 的 workspaceDigest 生成，只复制 Git 可见文件（git ls-files），
// 因此被 .gitignore 排除的子项目目录在快照里整体缺失、快照里也没有 .git。
// 跳过必须同时满足三个条件：整个目录不在、没有 Git 元数据、且该套件在 scripts/snapshot-optional.json
// 里被显式声明为「可因快照裁剪而缺失」。目录在而入口文件没了，说明是真删了，一律判失败。
export function planSuite({ directoryExists, entryExists, hasGit, declared }) {
  if (entryExists) return { action: 'run' };
  if (!directoryExists && !hasGit && declared) return { action: 'skip', reason: 'snapshot' };
  return { action: 'fail' };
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