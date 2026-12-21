'use client';

import { useState } from 'react';
import { Send, Clock, BellOff, AlertTriangle, History } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { ComposeTab, SchedulesTab, OptOutsTab } from '@/components/sms/tabs';
import { FailuresTab, ReminderHistoryTab } from '@/components/sms/ops-tabs';

/**
 * Compose and Schedules share a page here rather than getting a nav slot each:
 * the product's IA has one "Messages" entry, and scheduling is a property of a
 * message rather than a separate activity.
 */
const SUB_TABS = [
  { key: 'compose', label: 'Compose', icon: Send },
  { key: 'scheduled', label: 'Scheduled', icon: Clock },
  // A Chama Reminder group sends, so it owes its members the same right to
  // object as any other group — and with no inbound STOP handling, an officer
  // recording the request is the only way it can be honoured
  // (SMS-REAUDIT-2026-09-02 F1).
  // Chama Reminder IS the automations product, so its history and its failed
  // sends matter here at least as much as on the full portal.
  { key: 'failures', label: 'Failed', icon: AlertTriangle },
  { key: 'history', label: 'Automations', icon: History },
  { key: 'optouts', label: 'Opt-outs', icon: BellOff },
] as const;

type SubTab = (typeof SUB_TABS)[number]['key'];

export default function ReminderMessagesPage() {
  const [tab, setTab] = useState<SubTab>('compose');

  return (
    <div className="space-y-6">
      <PageHeader title="Messages" description="Write a message now, or set one to go out on a schedule" />

      <div className="flex flex-wrap gap-1 border-b">
        {SUB_TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={`inline-flex min-h-11 items-center gap-1.5 px-2 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px ${
              tab === key
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'compose' && <ComposeTab />}
      {tab === 'scheduled' && <SchedulesTab />}
      {tab === 'failures' && <FailuresTab />}
      {tab === 'history' && <ReminderHistoryTab />}
      {tab === 'optouts' && <OptOutsTab />}
    </div>
  );
}
