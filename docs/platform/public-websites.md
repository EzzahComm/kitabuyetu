# Managing the public websites

Kitabu Yetu super admins open **Backoffice → Website editor** and choose the hostname. Organisation coordinators open **Enterprise → Website editor** for their own site. The enterprise editor uses the existing branding permission and Premium Plus entitlement. Ordinary club member sign-in does not grant publishing rights.

1. Edit a headline, announcement, section text or accent colour. **Use original** resets one text field. The first colour restores the original palette.
2. **Preview text** shows the copy. **Save draft** shares the draft with authorised editors without changing the public page.
3. **Publish** replaces the public version. Reload the public address after a minute. **Restore previous version** swaps back to the previous publication and replaces the draft. If another editor has saved first, copy any unsaved text before refreshing.

## Enterprise template

Use Kitabu Yetu’s primary Finanza layout for new enterprise websites. Subira and Rotary use the same Jost and Inter typography, mobile navigation, split carousel, section headings, cards and footer. Keep each client’s links, content, accent colours and images separate. Retain the illustration disclosure until approved photography replaces the template images.

## Deployment boundaries

The Kitabu Yetu project owns the editor and the read-only published JSON. It never renders either site's public homepage. Each site has a static fallback. Published overrides live in Postgres and survive builds. Browsers with JavaScript disabled or without access to the content service see the bundled version. Do not store private material in public fields.

Subira's project builds only sites/subira. Its public hostname on Kitabu Yetu has a host-specific Vercel rewrite for the homepage and public assets to subirainternational.vercel.app. Preserve the route when changing domains. In sites/rotary, run `npm ci` and `npm run build`. Deploy only the contents of `sites/rotary/out` to the independent rotarybungoma Vercel project. The static fallback is in `lib/defaults.json` within that site and the website editor supplies published overrides. Do not assign its hostname to the main app.

When changing templates, test the field selectors against the rendered pages and update lib/website-defaults.json with new fallback text. Never replace a published record during deployment. Provision new sites explicitly using a verified organisation and hostname. Review ownership before any domain transfer.
