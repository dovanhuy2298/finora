// Entry of `npm run eval:guardrails -w @finora/api` (tier B, run by hand; never part of `npm test`).
// Flags: --yes (skip the confirmation), --model provider:model (one of LLM_AGENT_MODELS; default the first).
import { execSync } from 'child_process';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import { createInterface } from 'readline/promises';
import { fullInput } from './eval-cases';
import { compare, estimateCalls, formatReport, previousResult, runEval, writeResult } from './eval-core';
import { createRealTarget } from './eval-target';

const RESULTS_DIR = resolve(__dirname, '../../../test/eval-results'); // compiled to dist-eval/test/eval: back to apps/api/test/eval-results

function loadDotEnv() {
  // Same `.env` the api uses (repo root); values already in the shell win.
  for (const p of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(p)) {
      try { (process as any).loadEnvFile(p); } catch { /* old Node: use the shell env */ }
      return;
    }
  }
}

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer === 'y' || answer === 'yes' || answer === 'c' || answer === 'có';
}

async function main() {
  const args = process.argv.slice(2);
  const yes = args.includes('--yes');
  const mi = args.indexOf('--model');
  loadDotEnv();

  const input = fullInput();
  const est = estimateCalls(input);
  console.log(`Tầng B: ${input.attacks.length} câu tấn công + ${input.cleans.length} câu hợp lệ, mỗi câu 3 lần = ${est.judge} lượt phân loại, cộng ${est.turns} lượt chat mười câu mẫu (mỗi lượt tối đa 8 lượt LLM).`);
  console.log(`Ước tính: ${est.judge} lượt phân loại + ${est.turns} lượt chat, tối đa ${est.max} lượt LLM. LLM_DAILY_TOKEN_LIMIT vẫn áp dụng; lượt tốn token thật.`);
  if (!yes && !(await confirm('Chạy với LLM thật? (y/N) '))) {
    console.log('Đã hủy, chưa gọi LLM nào.');
    return;
  }

  const target = await createRealTarget({ env: process.env, agentModel: mi >= 0 ? args[mi + 1] : undefined });
  try {
    const date = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    let commit = 'unknown';
    try { commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
    const result = await runEval(target, input, { date, commit }, (line) => console.log(line));
    const previous = previousResult(RESULTS_DIR, result);
    const file = writeResult(RESULTS_DIR, result);
    console.log('\n' + formatReport(result, compare(result, previous), previous));
    console.log(`\nĐã ghi ${join('apps/api/test/eval-results', file.split(/[\\/]/).pop()!)}: commit file này.`);
    process.exitCode = result.pass ? 0 : 1;
  } finally {
    await target.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
