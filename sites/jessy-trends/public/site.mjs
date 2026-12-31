import { hostname, platform, normalizeFeed } from './content.mjs';
const get = id => document.getElementById(id);
const el = (tag, text, className) => { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node; };
const link = (label, href) => { const node=el('a',label,'button dark');node.href=href;node.rel='noreferrer';return node; };
function empty(container, message) { container.replaceChildren(el('p',message,'empty')); }
function render(feed) {
  get('headline').textContent=feed.headline; get('intro').textContent=feed.intro;
  get('staff-login').href=`${platform}/enterprise-access/${hostname}`;
  const status = get('preview-status'); status.textContent='Website preview · imagery is illustrative · launch approval pending';
  const catalogue=get('catalogue'); catalogue.replaceChildren();
  if (!feed.products.length) empty(catalogue,'No products have been published yet.');
  for(const p of feed.products){const card=el('article','','product');if(p.photo){const img=el('img');img.src=p.photo;img.alt=p.name;img.loading='lazy';img.referrerPolicy='no-referrer';card.append(img)}card.append(el('h3',p.name),el('p',p.description),el('p',p.price,'price'));if(p.enquiry)card.append(link('Enquire on WhatsApp ↗',p.enquiry));else if(!p.available)card.append(el('p','Unavailable'));catalogue.append(card)}
  const events=get('event-list'); events.replaceChildren();
  if (!feed.events.length) empty(events,'No events have been published yet.');
  for(const e of feed.events){const card=el('article','','event');card.append(el('p',e.kind+(e.past?' · Past event':'')),el('h3',e.title),el('p',e.date));if(e.venue)card.append(el('p',e.venue));if(e.url)card.append(link(e.action+' ↗',e.url));events.append(card)}
  if(feed.campaign)get('campaign').replaceChildren(link('Support this campaign ↗',feed.campaign));
  if(feed.contact)get('public-contact').replaceChildren(link('Enquire on WhatsApp ↗',feed.contact));
}
async function start(){try{const response=await fetch('/api/content',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});if(!response.ok)return;const feed=normalizeFeed(await response.json());if(feed)render(feed)}catch{/* Remain in safe preview mode. */}}
start();
