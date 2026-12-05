import nodemailer from 'nodemailer';
import { OUTREACH_SENDER } from '../../lib/enterprise-outreach';

async function main() {
  const host = process.env.ENTERPRISE_SMTP_HOST?.trim();
  const port = Number(process.env.ENTERPRISE_SMTP_PORT ?? 465);
  const pass = process.env.ENTERPRISE_SMTP_PASSWORD;

  if (!host || !pass || (port !== 465 && port !== 587)) {
    console.error('Set ENTERPRISE_SMTP_HOST, ENTERPRISE_SMTP_PASSWORD and ENTERPRISE_SMTP_PORT (465 or 587).');
    process.exitCode = 1;
    return;
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user: OUTREACH_SENDER.address, pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });

  try {
    await transport.verify();
    process.stdout.write(`SMTP authentication and TLS verified for ${OUTREACH_SENDER.address}.\n`);
  } catch {
    console.error('SMTP verification failed. Check the secure server, port and enterprise mailbox credentials.');
    process.exitCode = 1;
  } finally {
    transport.close();
  }
}

void main();
