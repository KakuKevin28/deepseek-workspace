#!/usr/bin/env node
// dev-deliver.mjs — 三工具协作的交付步骤：提交、打标签、推送。
// 由原生 DeepSeek 在 codex_review 通过后直接执行，不交给 Claude/Antigravity/Codex。
// 退出码：0 成功（含"无远端、如实未推送"）；1 不能交付（非仓库/无改动/git 失败）；2 标签已存在。

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

function parseArgs(argv) {
  const out = { dir: process.cwd(), message: '', tag: '', remote: '', pushOnly: false, noPush: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) fail('参数 ' + a + ' 缺少取值');
      i += 1;
      return v;
    };
    if (a === '--dir') out.dir = next();
    else if (a === '--message' || a === '-m') out.message = next();
    else if (a === '--tag') out.tag = next();
    else if (a === '--remote') out.remote = next();
    else if (a === '--push-only') out.pushOnly = true;
    else if (a === '--no-push') out.noPush = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else fail('未知参数 ' + a);
  }
  return out;
}

function fail(msg, code = 1) {
  console.error('[deliver] ' + msg);
  process.exit(code);
}

function git(dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    const err = ((e.stderr || '') + (e.stdout || '')) || e.message;
    fail('git ' + args.join(' ') + ' 失败：' + String(err).trim());
  }
}

function printHelp() {
  console.log([
    '用法：node dev-deliver.mjs --dir <仓库目录> --message "<类型>: <摘要>" [--tag <vX.Y.Z>] [选项]',
    '',
    '  --dir        仓库目录（默认当前目录）',
    '  --message    提交信息，提交时必填',
    '  --tag        标签名，创建 annotated tag',
    '  --remote     推送目标远端名（默认 origin，缺失时取第一个）',
    '  --push-only  不提交，只推送当前 HEAD 与标签',
    '  --no-push    只提交和打标签，不推送',
    '  --dry-run    只报告将要做什么，不写任何东西',
  ].join('\n'));
}

const args = parseArgs(process.argv.slice(2));
const dir = resolve(args.dir);
if (!existsSync(dir)) fail('目录不存在：' + dir);
const repo = git(dir, ['rev-parse', '--show-toplevel']);
// 全新仓库还没有任何提交时 HEAD 尚未出生，rev-parse --abbrev-ref HEAD 会失败，退回 symbolic-ref。
const branch = (() => {
  try {
    return execFileSync('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return execFileSync('git', ['-C', repo, 'symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  }
})();
const dirty = git(repo, ['status', '--porcelain']);

const report = { repo, branch, commit: '', tag: '', pushed: false, remote: '', pushedRefs: [], notes: [] };

if (args.pushOnly) {
  if (dirty) report.notes.push('工作区有未提交改动，--push-only 不会处理它们');
} else {
  if (!args.message.trim()) fail('缺少 --message');
  if (!dirty) fail('没有可提交的改动（工作区干净）');
  if (args.tag && git(repo, ['tag', '--list', args.tag])) fail('标签已存在：' + args.tag, 2);
  if (args.dryRun) {
    report.notes.push('dry-run：将提交以下改动');
    report.notes.push(dirty);
  } else {
    git(repo, ['add', '-A']);
    const staged = git(repo, ['diff', '--cached', '--name-only']);
    if (!staged) fail('暂存后没有差异，已中止');
    const conflict = staged.split('\n').filter((f) => {
      try {
        const body = execFileSync('git', ['-C', repo, 'show', ':' + f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return body.split('\n').some((line) => line === '=======' || /^(<<<<<<<|>>>>>>>) /.test(line));
      } catch {
        return false;
      }
    });
    if (conflict.length) fail('以下文件含冲突标记，已中止：' + conflict.join(', '));
    git(repo, ['commit', '-m', args.message]);
    report.commit = git(repo, ['rev-parse', 'HEAD']);
    if (args.tag) {
      git(repo, ['tag', '-a', args.tag, '-m', args.message]);
      report.tag = args.tag;
    }
  }
}

if (!report.commit) report.commit = git(repo, ['rev-parse', 'HEAD']);
if (!report.tag) {
  // 没有标签指向 HEAD 是正常情况（首次交付），不能当成 git 失败。
  try {
    const exact = execFileSync('git', ['-C', repo, 'describe', '--exact-match', '--tags', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (exact) report.tag = exact;
  } catch {}
}

const remotes = git(repo, ['remote']).split('\n').filter(Boolean);
const remote = args.remote || (remotes.includes('origin') ? 'origin' : remotes[0] || '');
if (args.noPush) report.notes.push('按 --no-push 跳过推送');
else if (!remote) report.notes.push('仓库没有配置远端，未推送（需要时先 git remote add origin <url>）');
else if (args.dryRun) report.notes.push('dry-run：将推送到 ' + remote);
else {
  report.remote = remote;
  git(repo, ['push', '-u', remote, branch]);
  report.pushedRefs.push(branch);
  const tagToPush = args.tag || report.tag;
  if (tagToPush) {
    git(repo, ['push', remote, 'refs/tags/' + tagToPush]);
    report.pushedRefs.push('refs/tags/' + tagToPush);
  }
  report.pushed = true;
}

console.log(JSON.stringify(report, null, 2));
