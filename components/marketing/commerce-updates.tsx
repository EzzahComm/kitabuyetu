import { ShoppingBag, Ticket } from 'lucide-react';
import { NewsletterSignupForm } from './newsletter-signup-form';
import { CONTACT, whatsappHref } from './routes';

export function CommerceUpdates({ source, preview }: { source: 'events' | 'store'; preview: boolean }) {
  const tickets = source === 'events';
  const Icon = tickets ? Ticket : ShoppingBag;
  return (
    <aside className="mt-8 grid gap-6 rounded-xl border border-brand-100 bg-brand-50/60 p-6 md:grid-cols-2">
      <div>
        <h2 className="flex items-center gap-3 font-display text-xl font-semibold">
          <Icon aria-hidden className="size-6 text-brand-700" />
          {tickets ? 'Tickets and registration' : 'Orders and payment'}
        </h2>
        {preview && (
          <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border border-dashed border-brand-300 bg-white p-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">
                {tickets ? 'Sample ticket' : 'Sample product'}
              </p>
              <p className="mt-1 font-display text-lg font-semibold">
                {tickets ? 'Community workshop' : 'Group T-shirt'}
              </p>
              <p className="text-sm text-finanza-text">
                {tickets ? 'One attendee · Date to be announced' : 'Size and colour options coming soon'}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700">
              Preview only
            </span>
          </div>
        )}
        <p className="my-3 text-sm">
          {tickets
            ? 'For ticketed events, check the closing date and follow the organiser’s checkout link. Keep the booking confirmation for entry.'
            : 'Choose an available option. Use checkout where offered or ask us to confirm the total, including delivery, on WhatsApp.'}
        </p>
        <a
          className="font-semibold text-brand-700 underline"
          href={whatsappHref(
            CONTACT.phones[0],
            tickets
              ? 'Hello Kitabu Yetu, I have a question about event tickets.'
              : 'Hello Kitabu Yetu, I have a question about orders and payment.',
          )}
        >
          Ask on WhatsApp
        </a>
      </div>
      <div>
        <h2 className="font-display text-xl font-semibold">
          {tickets ? 'Hear about new events' : 'Get Store updates'}
        </h2>
        <p className="my-3 text-sm">
          Join the Kitabu Yetu newsletter for news and offers. Signing up is optional and separate from your{' '}
          {tickets ? 'booking' : 'order'}.
        </p>
        <NewsletterSignupForm source={source} />
      </div>
    </aside>
  );
}
