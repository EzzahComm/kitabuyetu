// Illustrative monthly budgets in KES. Override with current contract rates.
function rate(key, fallback) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid cost input ' + key);
  return value;
}
const fixed = rate('KY_FIXED_KES', 15000);
const content = rate('KY_POSTS_MONTH', 12) * rate('KY_AI_PER_POST_KES', 10);
const perOrg =
  rate('KY_OPT_IN_SHARE', 0.75) * rate('KY_MESSAGES_MONTH', 6) * rate('KY_TEMPLATE_KES', 3) +
  rate('KY_DATA_PER_ORG_KES', 5);
if (rate('KY_OPT_IN_SHARE', 0.75) > 1) throw new Error('Opt-in share must be between zero and one');
process.stdout.write('organisations,fixed_and_content_kes,variable_kes,total_kes,per_organisation_kes\n');
for (const count of [10, 100, 500, 1000, 5000]) {
  const variable = count * perOrg;
  const total = fixed + content + variable;
  process.stdout.write(
    [count, ...[fixed + content, variable, total, total / count].map((n) => n.toFixed(2))].join(',') + '\n',
  );
}
