"""Run on the worker network with the two deployment secrets injected. Sends no mail."""
import os
import ssl
import smtplib
import imaplib
import sys

host = "mail.kitabuyetu.co.ke"
context = ssl.create_default_context()
context.minimum_version = ssl.TLSVersion.TLSv1_2
failed = False
for mailbox in ("careers", "hr"):
    username = mailbox + "@kitabuyetu.co.ke"
    password = os.environ.get(mailbox.upper() + "_SMTP_PASSWORD")
    if not password:
        print(username, "password absent")
        failed = True
        continue
    for protocol in ("SMTP", "IMAP"):
        try:
            if protocol == "SMTP":
                with smtplib.SMTP_SSL(host, 465, timeout=8, context=context) as client:
                    client.login(username, password)
            else:
                with imaplib.IMAP4_SSL(host, 993, ssl_context=context, timeout=8) as client:
                    client.login(username, password)
            print(username, protocol, "authenticated")
        except (OSError, smtplib.SMTPException, imaplib.IMAP4.error):
            print(username, protocol, "connection or authentication failed")
            failed = True
sys.exit(1 if failed else 0)
