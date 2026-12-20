// Run once per environment. Require a pre-created, access-reviewed private space.
const lists = [
  'Sales & Growth',
  'Customer Success',
  'Customer Support',
  'Finance & Operations',
  'Product & Engineering',
  'Marketing',
  'Management',
];
const apply = process.argv.includes('--apply');
const space = process.env.CLICKUP_SPACE_ID;
const token = process.env.CLICKUP_API_TOKEN;
async function api(path, body) {
  const res = await fetch('https://api.clickup.com/api/v2/' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error('ClickUp returned ' + res.status);
  return res.json();
}
if (!token || !space) {
  if (apply) throw Error('Missing space ID or token');
  process.stdout.write(['Offline plan for private Kitabu Yetu space', ...lists, ''].join('\n'));
} else {
  const { spaces } = await api('team/90152560576/space?archived=false');
  const selected = spaces.find((s) => s.id === space && s.name === 'Kitabu Yetu');
  if (!selected || selected.private !== true) throw Error('Cannot verify private Kitabu Yetu space');
  const path = 'space/' + space + '/list';
  const existing = (await api(path + '?archived=false')).lists;
  for (const name of lists) {
    const matches = existing.filter((l) => l.name === name);
    if (matches.length > 1) throw Error('Resolve duplicate list ' + name);
    const list = matches[0] ?? (apply ? await api(path, { name }) : null);
    process.stdout.write(name + ' ' + (list?.id ?? 'would create') + '\n');
  }
}
