// 工作区验收入口：给 dev_team 的快测（--quick）与完整回归（--full）共用。
// 用法：node scripts/verify.mjs [--quick|--full]
// 只依赖 Node 标准库，不引入新依赖。退出码：0 表示本次执行的检查全部通过（浏览器与快照套件只跳过、
// 不计入通过范围），1 有失败项，2 用法错误。
// 该入口由 .dsh/verification.json 登记，dev_team 的快测与完整回归都走这里。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planSuite, parseSnapshotOptional } from './lib/suite-plan.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [mode = '--quick', ...extra] = process.argv.slice(2);
if (!['--quick', '--full'].includes(mode) || extra.length > 0) {
  console.error('用法：node scripts/verify.mjs [--quick|--full]');
  process.exitCode = 2;
} else {
  // 不参与验收的目录：依赖、版本库、临时脚本、构建产物、录屏。
  const SKIP_DIRS = new Set(['node_modules', '.git', '_tmp', 'dist', '.cache', 'recordings', '.dsh-tool-vision']);
  // 各子项目的 Node 原生测试入口；浏览器 CDP 用例依赖本地服务与 Chrome，不放进本入口。
  // VERIFY_SUITES_JSON 仅供自检用例注入假项目用，正常运行不要设置。
  const SUITES = process.env.VERIFY_SUITES_JSON
    ? { quick: JSON.parse(process.env.VERIFY_SUITES_JSON), full: JSON.parse(process.env.VERIFY_SUITES_JSON) }
    : {
        quick: [
          { dir: 'scripts', args: ['tests/suite-plan.test.mjs'], label: '套件决策自检' },
          { dir: 'scripts', args: ['tests/snapshot-behavior.test.mjs'], label: '快照行为自检' },
          { dir: 'dsh-workflow-sample', args: ['tests/verify.mjs', '--quick'], label: 'workflow 样例单元测试' },
        ],
        full: [
          { dir: 'scripts', args: ['tests/suite-plan.test.mjs'], label: '套件决策自检' },
          { dir: 'scripts', args: ['tests/snapshot-behavior.test.mjs'], label: '快照行为自检' },
          { dir: 'dsh-workflow-sample', args: ['tests/verify.mjs', '--full'], label: 'workflow 样例完整测试' },
        ],
      };
  const BROWSER_SUITES = ['TANK-WAR（tests/cdp-test.mjs）', 'Downloads/airplane-war（tools/e2e-test.js）', 'Downloads/tank-battle（tests/run-cdp.mjs）'];

  const failures = [];
  let checks = 0;
  const pass = (label) => { checks += 1; console.log('PASS  ' + label); };
  const fail = (label, detail) => { checks += 1; failures.push(label); console.log('FAIL  ' + label + (detail ? '：' + detail : '')); };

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
  const jsonFiles = files.filter((file) => file.endsWith('.json') && !file.endsWith('package-lock.json'));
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
  // 快照裁剪只在「scripts/snapshot-optional.json 显式声明过」的套件上允许跳过，其余缺失一律失败。
  const hasGit = existsSync(join(ROOT, '.git'));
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
      hasGit,
      declared: declared.has(suite.dir),
    });
    if (plan.action === 'skip') {
      console.log('SKIP  ' + suite.label + '：候选快照未包含 ' + suite.dir + '（已在 snapshot-optional.json 声明）');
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