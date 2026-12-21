import { checkHubBatch } from '../../lib/hub/dry-run';

async function main() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('Input exceeds 2 MiB');
    chunks.push(chunk);
  }
  const report = checkHubBatch(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.eligibleForReview !== report.received) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof SyntaxError ? 'Expected a JSON array on stdin' : error.message);
  process.exitCode = 1;
});
