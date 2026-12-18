// Code by Zapier (JavaScript). Map the four Catch Hook fields to inputData.
const { eventId, requestId, batch, kind } = inputData;
const messages = {
  submit: 'Ready for finance review',
  reminder: 'Finance review due',
  escalation: 'Finance review overdue',
  approve: 'Finance review approved. Production authorization remains separate.',
  reject: 'Finance review rejected',
};
if (
  requestId !== 'FIN-20261216-01' ||
  !['A', 'B'].includes(batch) ||
  !Object.hasOwn(messages, kind) ||
  typeof eventId !== 'string' ||
  !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}-[a-z]+$/.test(eventId) ||
  !eventId.endsWith('-' + kind)
) {
  throw new Error('Invalid finance notice');
}
output = {
  eventId,
  route: kind === 'escalation' ? 'escalation' : 'review',
  subject: requestId + ' · Batch ' + batch,
  message: messages[kind],
};
