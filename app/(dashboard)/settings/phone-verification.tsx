'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';

type Status = { ending: string; verified: boolean };
const path = '/auth/phone-verification';
export function PhoneVerification() {
  const [state, setState] = useState<Status>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    api
      .get<Status>(path)
      .then((data) => {
        if (active) setState(data);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [reload]);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  async function submit(action: 'send' | 'verify') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.post<Status>(path, action === 'send' ? { action } : { action, code });
      setState(result);
      setCode('');
      if (action === 'send') {
        setWait(60);
        setSent(true);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card id="phone-verification">
      <CardHeader>
        <CardTitle className="text-base">Phone verification</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p role="status">
          {state
            ? state.verified
              ? `Verified mobile number ending in ${state.ending}.`
              : `Registered mobile number ending in ${state.ending}.`
            : !error && 'Checking verification status…'}
        </p>
        {state && !state.verified && (
          <>
            <p>Only request a code if this is your number. If it is wrong, contact your group administrator.</p>
            {sent && <p role="status">Use the latest six-digit SMS code within five minutes. Never share it.</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant={sent ? 'outline' : 'default'}
                disabled={busy || wait > 0}
                onClick={() => submit('send')}
              >
                {wait ? `Resend in ${wait}s` : sent ? 'Resend code' : 'Send SMS code'}
              </Button>
              {!sent && (
                <Button type="button" variant="outline" onClick={() => setSent(true)}>
                  I have a code
                </Button>
              )}
            </div>
            {sent && (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit('verify');
                }}
              >
                <label htmlFor="phone-otp">SMS verification code</label>
                <Input
                  id="phone-otp"
                  className="max-w-48"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
                <Button type="submit" disabled={busy || code.length !== 6}>
                  Verify phone
                </Button>
              </form>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {!state && error && (
          <Button
            variant="outline"
            onClick={() => {
              setError('');
              setReload((v) => v + 1);
            }}
          >
            Retry
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
