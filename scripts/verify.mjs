// 工作区验收入口：给 dev_team 的快测（--quick）与完整回归（--full）共用。
// 用法：node scripts/verify.mjs [--quick|--full]
// 只依赖 Node 标准库，不引入新依赖。退出码：0 表示本次执行的检查全部通过（浏览器与快照套件只跳过、
// 不计入通过范围），1 有失败项，2 用法错误。
// 该入口由 .dsh/verification.json 登记，dev_team 的快测与完整回归都走这里。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSnapshotDirectory, planSuite, parseSnapshotOptional } from './lib/suite-plan.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [mode = '--quick', ...extra] = process.argv.slice(2);
if (!['--quick', '--full'].includes(mode) || extra.length > 0) {
  console.error('用法：node scripts/verify.mjs [--quick|--full]');
  process.exitCode = 2;
} else {
  // 不参与验收的目录：依赖、版本库、临时脚本、构建产物、录屏。
  const SKIP_DIRS = new Set(['node_modules', '.git', '_tmp', 'dist', '.cache', 'recordings', '.dsh-tool-vision']);
  // 各子项目的 Node 原生测试入口登记在受版本控制的 scripts/suites.json 里：清单是审查对象，
  // 不允许被环境变量临时替换，否则一个遗留的 `[]` 就能让两档验收空转着退出 0。
  // 浏览器 CDP 用例依赖本地服务与 Chrome，不放进本入口。
  let SUITES;
  const BROWSER_SUITES = ['TANK-WAR（tests/cdp-test.mjs）', 'Downloads/airplane-war（tools/e2e-test.js）', 'Downloads/tank-battle（tests/run-cdp.mjs）'];

  const failures = [];
  let checks = 0;
  const pass = (label) => { checks += 1; console.log('PASS  ' + label); };
  const fail = (label, detail) => { checks += 1; failures.push(label); console.log('FAIL  ' + label + (detail ? '：' + detail : '')); };

  const SUITE_MODES = ['quick', 'full'];
  // 清单格式：{ "quick": [{ dir, args, label }], "full": [...] }；任何一项不合规都算失败，
  // 以免清单被写坏后验收「零套件通过」。
  function loadSuites() {
    const file = join(ROOT, 'scripts', 'suites.json');
    const empty = { quick: [], full: [] };
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    } catch (error) {
      fail('套件清单 scripts/suites.json', error.message);
      return empty;
    }
    // 顶层必须是对象：JSON.parse('null')、'[]'、'"x"' 都能解析成功，但后面按名字取清单会抛 TypeError。
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fail('套件清单 scripts/suites.json', '顶层必须是对象，形如 {"quick": [{dir, args, label}], "full": [...]}');
      return empty;
    }
    const problems = [];
    const plan = { quick: [], full: [] };
    for (const name of SUITE_MODES) {
      const list = parsed[name];
      if (!Array.isArray(list) || list.length === 0) { problems.push(name + ' 必须是非空数组'); continue; }
      list.forEach((item, index) => {
        const where = name + '[' + index + ']';
        if (!item || typeof item !== 'object' || Array.isArray(item)) { problems.push(where + ' 必须是对象'); return; }
        const badDir = typeof item.dir !== 'string' || item.dir.trim() === '';
        const badArgs = !Array.isArray(item.args) || item.args.length === 0
          || item.args.some((arg) => typeof arg !== 'string' || arg === '');
        const badLabel = typeof item.label !== 'string' || item.label.trim() === '';
        if (badDir) problems.push(where + '.dir 必须是非空字符串');
        if (badArgs) problems.push(where + '.args 必须是非空字符串数组');
        if (badLabel) problems.push(where + '.label 必须是非空字符串');
        if (!badDir && !badArgs && !badLabel) plan[name].push({ dir: item.dir, args: item.args, label: item.label });
      });
    }
    if (problems.length > 0) fail('套件清单 scripts/suites.json', problems.join('；'));
    return plan;
  }

  SUITES = loadSuites();

  function walk(directory, out = []) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(join(directory, entry.name), out);
      } else if (entry.isFile()) {
        // 调试留下的 .tmp-* 产物不是项目代码，跳过以免噪声
        if (entry.name.startsWith('.tmp-')) continue;
        out.push(join(directory, entry.name));
      }
    }
    return out;
  }

  const files = walk(ROOT);
  const toLabel = (file) => relative(ROOT, file).replace(/\\/g, '/');

  // 1. 语法：所有 .js/.mjs/.cjs 都能被 Node 解析。
  const scriptFiles = files.filter((file) => /\.(?:[cm]?js)$/u.test(file));
  for (const file of scriptFiles) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0) pass('语法 ' + toLabel(file));
    else fail('语法 ' + toLabel(file), (result.stderr || '').trim().split('\n').slice(0, 2).join(' '));
  }

  // 2. JSON：配置与清单都能解析（package-lock 体积大且由 npm 维护，跳过）。
  //    scripts/suites.json 由 loadSuites() 统一诊断，这里跳过，免得同一个损坏被记两条失败。
  const suiteManifest = join(ROOT, 'scripts', 'suites.json');
  const jsonFiles = files.filter((file) => file.endsWith('.json')
    && !file.endsWith('package-lock.json')
    && resolve(file) !== resolve(suiteManifest));
  for (const file of jsonFiles) {
    try {
      JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
      pass('JSON ' + toLabel(file));
    } catch (error) {
      fail('JSON ' + toLabel(file), error.message);
    }
  }

  // 3. 插件清单：cordis.patch.yml 必须和可用的 package.json 配套。
  const patchFiles = files.filter((file) => file.endsWith('cordis.patch.yml'));
  for (const patch of patchFiles) {
    const directory = resolve(patch, '..');
    const manifest = join(directory, 'package.json');
    if (!existsSync(manifest)) { fail('插件清单 ' + toLabel(directory), '缺少 package.json'); continue; }
    const parsed = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/u, ''));
    const missing = ['name', 'version'].filter((key) => typeof parsed[key] !== 'string' || !parsed[key]);
    if (missing.length > 0) fail('插件清单 ' + toLabel(directory), 'package.json 缺少 ' + missing.join('、'));
    else if (statSync(patch).size === 0) fail('插件清单 ' + toLabel(directory), 'cordis.patch.yml 为空');
    else pass('插件清单 ' + toLabel(directory) + ' (' + parsed.name + '@' + parsed.version + ')');
  }

  // 4. 验收配置：与 bridge 的读取规则保持一致，入口脚本必须真实存在。
  const configFiles = files.filter((file) => /[\\/]\.dsh[\\/]verification\.json$/u.test(file));
  for (const file of configFiles) {
    const directory = resolve(file, '..', '..');
    let parsed;
    try { parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/u, '')); }
    catch (error) { fail('验收配置 ' + toLabel(file), error.message); continue; }
    const problems = [];
    for (const key of ['quick', 'full']) {
      const args = parsed[key];
      if (!Array.isArray(args) || args.length < 1 || args.length > 12) { problems.push(key + ' 必须是 1–12 项的数组'); continue; }
      if (typeof args[0] !== 'string' || !/^[^-].*\.(?:[cm]?js)$/u.test(args[0])) { problems.push(key + '[0] 必须是相对 Node 脚本路径'); continue; }
      if (!existsSync(join(directory, args[0]))) problems.push(key + ' 指向的 ' + args[0] + ' 不存在');
      if (args.some((arg) => typeof arg !== 'string' || arg.length === 0 || arg.length > 300 || /\p{Cc}/u.test(arg))) problems.push(key + ' 含非法参数');
    }
    if (problems.length > 0) fail('验收配置 ' + toLabel(file), problems.join('；'));
    else pass('验收配置 ' + toLabel(file));
  }

  // 5. 运行时：跑各子项目登记的原生测试入口。
  // 快照裁剪只在「确实是 bridge 的审查快照目录（固定前缀 + 没有 .git）」且「scripts/snapshot-optional.json
  // 显式声明过」的套件上允许跳过；普通源码副本（哪怕撞上同样前缀）缺失套件一律失败，免得门禁被空跑绕过。
  const snapshot = isSnapshotDirectory(basename(ROOT), { hasGit: existsSync(join(ROOT, '.git')) });
  const optionalFile = join(ROOT, 'scripts', 'snapshot-optional.json');
  let declared = new Set();
  if (existsSync(optionalFile)) {
    try {
      declared = parseSnapshotOptional(readFileSync(optionalFile, 'utf8'));
    } catch (error) {
      fail('快照声明清单 scripts/snapshot-optional.json', String(error && error.message ? error.message : error));
    }
  }
  for (const suite of SUITES[mode === '--full' ? 'full' : 'quick']) {
    const directory = join(ROOT, suite.dir);
    const entry = join(directory, suite.args[0]);
    const plan = planSuite({
      directoryExists: existsSync(directory),
      entryExists: existsSync(entry),
      snapshot,
      declared: declared.has(suite.dir),
    });
    if (plan.action === 'skip') {
      console.log('SKIP  ' + suite.label + '：候选快照未包含 ' + suite.dir
        + '（当前是 bridge 的审查快照目录，只复制 Git 可见文件；该套件已在 scripts/snapshot-optional.json 声明）');
      continue;
    }
    if (plan.action === 'fail') { fail(suite.label, '找不到 ' + suite.dir + '/' + suite.args[0]); continue; }
    console.log('运行  ' + suite.label + '（node ' + suite.args.join(' ') + '）');
    const result = spawnSync(process.execPath, suite.args, { cwd: directory, stdio: 'inherit', windowsHide: true });
    if (result.status === 0) pass(suite.label);
    else fail(suite.label, '退出码 ' + String(result.status ?? result.signal));
  }

  if (mode === '--full') {
    for (const suite of BROWSER_SUITES) console.log('SKIP  ' + suite + '：依赖本地服务与 Chrome，请单独运行');
  }

  console.log('——');
  console.log('共 ' + checks + ' 项，失败 ' + failures.length + ' 项（' + (mode === '--full' ? '完整回归' : '快测') + '）');
  process.exitCode = failures.length === 0 ? 0 : 1;
}