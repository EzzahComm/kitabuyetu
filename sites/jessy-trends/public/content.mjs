export const platform = 'https://www.kitabuyetu.co.ke';
export const hostname = 'jessytrends.ezzahcomm.co.ke';
const phone = /^\+[1-9]\d{7,14}$/;
const slug = /^[A-Za-z0-9_-]{1,120}$/;
const money = /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/;
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
export function https(value) {
  if (typeof value !== 'string' || value.length > 600 || !/^https:\/\//i.test(value)) return '';
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
export function whatsapp(number, message) {
  return phone.test(number) ? `https://wa.me/${number.slice(1)}?text=${encodeURIComponent(message)}` : '';
}
export function campaignLink(value) { return typeof value === 'string' && slug.test(value) ? `${platform}/fundraise/${encodeURIComponent(value)}` : ''; }
export function priceLabel(value) {
  return typeof value === 'string' && money.test(value) ? new Intl.NumberFormat('en-KE', {style:'currency',currency:'KES'}).format(Number(value)) : '';
}
export function normalizeFeed(payload, now = Date.now()) {
  // Reject any wrong-tenant response, even if the upstream route is misconfigured.
  if (payload?.hostname !== hostname || payload?.brand?.name !== 'Jessy Trends' || !payload?.site) return null;
  const s = payload.site;
  const headline = text(s.headline,90);
  if (!headline) return null;
  const number = typeof s.whatsapp === 'string' && phone.test(s.whatsapp) ? s.whatsapp : '';
  const products = (Array.isArray(s.products) ? s.products.slice(0,50) : []).flatMap(p => {
    const name = text(p?.name,80), price = priceLabel(p?.price);
    if (!name || !price) return [];
    return [{name, price, description:text(p.description,160), photo:https(p.photo), available:p.available===true,
      enquiry:p.available===true ? whatsapp(number, `Hello Jessy Trends, I'm interested in ${name} (${price}). Please confirm availability and delivery.`) : ''}];
  });
  const date = new Intl.DateTimeFormat('en-KE',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Nairobi'});
  const events = (Array.isArray(s.events) ? s.events.slice(0,30) : []).flatMap(e => {
    const title = text(e?.title,90), start = Date.parse(e?.start), end = Date.parse(e?.end);
    if (!title || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    const past = end <= now;
    return [{title,start,end,past,kind:e.kind==='Webinar'?'Webinar':'Event',venue:text(e.venue,80),date:date.formatRange(new Date(start),new Date(end))+' EAT',url:https(past?e.replay:e.url),action:past?'View recap':e.action==='Get tickets'?'Get tickets':'Register'}];
  }).sort((a,b) => Number(a.past)-Number(b.past) || (a.past?b.start-a.start:a.start-b.start));
  return {headline,intro:text(s.intro,200),products,events,campaign:campaignLink(s.campaign),contact:whatsapp(number,'Hello Jessy Trends, I would like to make an enquiry.')};
}
