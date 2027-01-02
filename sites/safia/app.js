'use strict';
const $ = selector => document.querySelector(selector);
const base = 'https://safiainnerwheelclub.kitabuyetu.co.ke/';
const host = new URL(base).hostname;
const modal = $('dialog'), content = $('#content');
const esc = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let products=[], phone='', notes='', list=new Map();
const picture = item => '<img src="'+esc(item.image)+'" alt="'+esc(item.name)+(item.sample?' illustration':'')+'">';
const price = item => item.sample?'Price on request':item.available?'KES '+Number(item.price).toLocaleString('en-KE'):'Currently unavailable';
const itemLink = item => base+(item.inventory?'?sku='+item.inventory.id:item.sample?item.key+'.html':'?product='+encodeURIComponent(item.name));
function facebook(item) {
  const link=new URL(itemLink(item));
  link.searchParams.set('utm_source','facebook');
  link.searchParams.set('utm_medium','social');
  link.searchParams.set('utm_campaign','malakisi_shop');
  const wa=new URL(link);wa.searchParams.set('utm_source','whatsapp');
  const message=item.name+(item.sample?'':' · KES '+item.price)+' · '+wa.href;
  return '<a class="btn whatsapp" target="_blank" rel="noopener noreferrer" aria-label="Share '+esc(item.name)+' on WhatsApp" href="https://wa.me/?text='+encodeURIComponent(message)+'">WhatsApp ↗</a><a class="btn facebook" target="_blank" rel="noopener noreferrer" aria-label="Share '+esc(item.name)+' on Facebook" href="https://www.facebook.com/sharer/sharer.php?u='+encodeURIComponent(link.href)+'">Facebook ↗</a>';
}
function openPanel(html) {
  content.innerHTML=html;
  if(!modal.open) modal.showModal();
  modal.scrollTop=0;
  $('#close').focus({preventScroll:true});
}
async function copy(button,text) {
  try {await navigator.clipboard.writeText(text); button.textContent='Copied ✓';}
  catch {window.prompt('Copy this text', text);}
}
$('#profileLink').onclick=e=>copy(e.currentTarget,base+'#founder');
$('#close').onclick=()=>modal.close();
modal.addEventListener('close',()=>{
  if(location.pathname!=='/'||new URL(location).searchParams.has('product')||new URL(location).searchParams.has('sku')){
    history.replaceState(null,'','/#shop');$('#shop').scrollIntoView();
  }
});
function count() {
  $('#count').textContent=[...list.values()].reduce((sum,n)=>sum+n,0);
  try {sessionStorage.setItem('malakisi-quotes',JSON.stringify([...list]));}catch{}
}
function render(category='All') {
  const cats=[...new Set(['All',...products.map(p=>p.category)])];
  $('#filters').innerHTML=cats.map(c=>'<button aria-pressed="'+(c===category)+'">'+c+'</button>').join('');
  $('#filters').querySelectorAll('button').forEach(b=>b.onclick=()=>render(b.textContent));
  $('#items').replaceChildren();
  for(const p of products.filter(p=>category==='All'||p.category===category)){
    const card=document.createElement('article');
    card.innerHTML='<button class="art" aria-label="View '+esc(p.name)+'">'+picture(p)+'</button><h3>'+esc(p.name)+'</h3><p>'+price(p)+(p.sample?' · Illustrated example':p.inventory?' · '+p.inventory.stock+' in stock':'')+'</p><div class="row"><button>View details →</button>'+facebook(p)+'</div>';
    card.querySelectorAll('button').forEach(b=>b.onclick=()=>details(p));
    $('#items').append(card);
  }
}
function details(p) {
  openPanel('<h2 id="title">'+esc(p.name)+'</h2>'+picture(p)+'<p>'+esc(p.description)+'</p><strong>'+price(p)+'</strong>'+(p.sample?'<p>Illustrated example. Confirm fabric, design and availability before ordering.</p>':'')+
    (p.available?'<label>Quantity <input id="qty" type="number" required min="1" max="'+Math.min(9999,p.inventory?.stock??9999)+'" value="'+(list.get(p.key)||1)+'"></label><button class="btn" id="add">'+(list.has(p.key)?'Update':'Add to')+' quote list</button>':'')+
    '<div class="actions">'+facebook(p)+'<button id="caption">Copy Facebook post</button><button id="link">Copy link</button></div>');
  $('#link').onclick=e=>copy(e.currentTarget,itemLink(p));
  $('#caption').onclick=e=>copy(e.currentTarget,(p.key==='uniforms'?'Does your school need uniforms next term?':'Looking for '+p.name.toLowerCase()+'?')+' Explore the Inner Wheel Club of Safia’s tailoring project in Malakisi, Kenya. '+p.description+' Please share with a local buyer. '+itemLink(p)+(p.sample?'?':'&')+'utm_source=facebook&utm_medium=social&utm_campaign=malakisi_shop');
  if(p.available) $('#add').onclick=()=>{
    if(!$('#qty').reportValidity())return;
    list.set(p.key,$('#qty').valueAsNumber);count();bag();
  };
}
function bag(){
  const chosen=products.filter(p=>list.has(p.key));
  const orderable=chosen.length>0&&chosen.every(p=>p.inventory);
  const mixed=chosen.some(p=>p.inventory)&&!orderable;
  openPanel('<h2 id="title">Your quote list</h2>'+(chosen.length?chosen.map((p,i)=>'<div class="row"><label>'+esc(p.name)+' <input aria-label="'+esc(p.name)+' quantity" type="number" min="1" max="'+Math.min(9999,p.inventory?.stock??9999)+'" required value="'+list.get(p.key)+'"></label><button data-remove="'+i+'">Remove</button></div>').join('')+
    '<label>Sizes, colours, delivery town and preferred date<textarea id="notes" rows="3" maxlength="800">'+esc(notes)+'</textarea></label><p>'+(orderable?'Send an order request to the club for confirmation. No payment is taken.':mixed?'Remove illustrated examples and untracked items to request a stock order.':phone?'Review your request with the club on WhatsApp. Prices and delivery require confirmation.':'The club has no published order contact yet. Copy your request for later. Nothing is sent and no payment is taken.')+'</p><div class="actions"><button id="copy">Copy request</button>'+(phone?'<button id="send" class="btn">Open WhatsApp ↗</button>':'')+'</div>':'<p>Choose an item and quantity to prepare a request.</p>')+'<button id="back">Continue shopping</button>');
  $('#back').onclick=()=>{modal.close();$('#shop').scrollIntoView()};
  if(!chosen.length)return;
  $('#notes').oninput=e=>notes=e.target.value;
  content.querySelectorAll('input').forEach((el,i)=>el.oninput=()=>{
    if(el.validity.valid){list.set(chosen[i].key,el.valueAsNumber);count()}
  });
  content.querySelectorAll('[data-remove]').forEach((b,i)=>b.onclick=()=>{list.delete(chosen[i].key);count();bag()});
  const message=()=>['Hello Inner Wheel Club of Safia, please quote for the following items.',...chosen.map(p=>list.get(p.key)+' × '+p.name),notes,'Please confirm availability, total cost including transport and delivery date.'].join('\n');
  const valid=()=>[...content.querySelectorAll('input[type=number]')].every(el=>el.reportValidity());
  $('#copy').onclick=e=>valid()&&copy(e.currentTarget,message());
  if(orderable) orderForm(chosen,valid);
  if(phone)$('#send').onclick=()=>{if(valid())window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(message()),'_blank','noopener,noreferrer')};
}
$('#bag').onclick=bag;
const referral=new URL(location.href).searchParams.get('utm_source');
if(['facebook','whatsapp'].includes(referral))try{sessionStorage.setItem('shop-source',referral)}catch{}
let lastAttempt;
function orderForm(chosen,valid){
  const panel=document.createElement('section');
  content.insertBefore(panel,$('#back'));
  panel.innerHTML='<b id="total"></b><label>Phone including country code<input id="buyer" type="tel" required autocomplete="tel" placeholder="+254…" maxlength="20"></label><p>Your phone and order details go to authorised staff for follow-up. Please omit sensitive information.</p><button id="submitOrder" class="btn">Send order request</button><p role="status" id="receipt"></p>';
  function total(){
    const cents=chosen.reduce((sum,p)=>sum+Math.round(Number(p.price)*100)*list.get(p.key),0);
    $('#total').textContent='KES '+(cents/100).toLocaleString('en-KE')+' before delivery';
  }
  total();content.oninput=()=>{if($('#total'))total()};
  $('#submitOrder').onclick=async()=>{
    if(!valid())return;
    let contact=$('#buyer').value.replace(/[ ()-]/g,'').replace(/^0(?=[17]\d{8}$)/,'+254');
    const receipt=$('#receipt');
    if(!/^\+[1-9]\d{7,14}$/.test(contact)){receipt.textContent='Enter a valid phone number with country code.';return}
    let channel='direct';
    try{channel=sessionStorage.getItem('shop-source')||channel}catch{}
    const payload={contact,notes,channel,items:chosen.map(p=>({id:p.inventory.id,price:p.price,quantity:list.get(p.key)}))};
    const signature=JSON.stringify(payload);
    if(lastAttempt?.signature!==signature)lastAttempt={signature,id:crypto.randomUUID()};
    const controls=modal.querySelectorAll('button,input,textarea');
    controls.forEach(el=>el.disabled=true);
    const prevent=e=>e.preventDefault();
    modal.addEventListener('cancel',prevent);
    receipt.textContent='Sending…';
    try{
      const response=await fetch('https://www.kitabuyetu.co.ke/api/public/enterprise-sites/'+host+'/orders',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,requestId:lastAttempt.id}),signal:AbortSignal.timeout(15000)});
      const result=await response.json();
      if(!response.ok||!result.id){receipt.textContent=result.error||'Request failed. Please retry.';return}
      list.clear();count();notes='';lastAttempt=null;
      openPanel('<h2 id="title">Request received</h2><p>Reference #'+esc(result.id.slice(0,8))+'</p><p>Awaiting club confirmation. No payment has been taken.</p>');
    }catch{receipt.textContent='Delivery uncertain. Retry here with the same details to avoid duplicates.'}
    finally{controls.forEach(el=>el.disabled=false);modal.removeEventListener('cancel',prevent)}
  };
}
async function init(){
  const rows=await fetch('/catalog.json').then(r=>r.json());
  products=rows.map(([key,name,category,description])=>({key,name,category,description,image:'/'+key+'.svg',sample:true,available:true}));
  $('#bag').disabled=true;
  if(location.hostname===host){
    try{
      const data=await fetch('https://www.kitabuyetu.co.ke/api/public/enterprise-sites/'+host,{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4500)}).then(r=>r.json());
      if(data.hostname!==host)throw Error();
      const s=data.site;
      if(s.headline!=='Women. Work. Possibility.')$('h1').textContent=s.headline;
      $('#intro').textContent=s.intro;
      if(/^\+[1-9]\d{7,14}$/.test(s.whatsapp))phone=s.whatsapp.slice(1);
      if(s.products?.length){
        products.unshift(...s.products.map((p,i)=>({...p,available:p.available&&(!p.inventory||p.inventory.stock>0),key:p.inventory?.id||'listing:'+p.name+':'+i,category:'Club listings',image:p.photo||'/hero.webp'})));
        $('#info').textContent='Browse club listings and illustrated examples. Confirm availability and delivery before ordering.';
      }
    }catch{ /* Local collection stays available. */ }
  }
  render();
  try{for(const [key,n] of JSON.parse(sessionStorage.getItem('malakisi-quotes')||'[]'))if(products.some(p=>p.key===key&&p.available)&&Number.isInteger(n)&&n>0&&n<=9999)list.set(key,n)}catch{}
  count();
  $('#bag').disabled=false;
  const entry=products.find(p=>p.sample?location.pathname==='/'+p.key+'.html':(new URL(location).searchParams.get('product')===p.name||(p.inventory&&new URL(location).searchParams.get('sku')===p.inventory.id)));
  if(entry&&!modal.open)details(entry);
}
init().catch(()=>{$('#info').textContent='The collection could not load. Please refresh this page.'});

// The private key travels in the URL fragment, never in a request URL.
function checkout(){
  const key=location.hash.match(/^#pay=([a-f0-9-]{36})$/i)?.[1];
  if(!key||location.hostname!==host)return;
  history.replaceState(null,'','/');
  openPanel('<h2 id="title">Pay by M-Pesa</h2><p>Enter the Kenyan mobile number used for the order. We’ll check the confirmed amount first.</p><label>Order phone<input id="payer" type="tel" autocomplete="tel" placeholder="07… or +254…" maxlength="16"></label><p id="paymentNotice" role="status"></p><button class="btn" id="pay">Check order</button><p>Payment goes to Kitabu Yetu’s PayBill for the Inner Wheel Club of Safia. Delivery is separate. Enter your PIN only on the M-Pesa prompt.</p>');
  const button=$('#pay'),field=$('#payer'),notice=$('#paymentNotice');
  let action='check',timer,checks=0;
  modal.addEventListener('close',()=>clearTimeout(timer),{once:true});
  async function run(step){
    if(!button.isConnected||button.disabled)return;
    clearTimeout(timer);
    const phone=field.value.replace(/[ ()-]/g,'');
    if(!/^(?:0|\+?254)[17]\d{8}$/.test(phone)){notice.textContent='Enter a Kenyan mobile number.';return;}
    button.disabled=true;field.disabled=true;
    button.textContent='Checking…';
    try{
      const response=await fetch('https://www.kitabuyetu.co.ke/api/public/enterprise-sites/'+host+'/payment',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',cache:'no-store',body:JSON.stringify({key,phone,action:step}),signal:AbortSignal.timeout(20000)});
      const result=await response.json();
      if(!response.ok){if(response.status===404)field.disabled=false;throw Error()}
      const total='KES '+Number(result.amount).toLocaleString('en-KE');
      const messages={unpaid:'Ready to pay.',pending:'Awaiting M-Pesa verification. Check your phone. Do not pay twice.',failed:'Previous attempt failed. Check your M-Pesa messages before retrying.',limited:'Please wait before requesting another prompt.',review:'Payment needs review. Contact the club before paying again.',paid:'Payment verified. Thank you!'};
      notice.textContent='Order #'+result.order+' · '+total+' · '+messages[result.state];
      action=['unpaid','failed'].includes(result.state)?'pay':'check';
      button.textContent=action==='pay'?'Send M-Pesa prompt · '+total:'Refresh status';
      button.hidden=result.state==='paid';
      if(result.state==='pending'&&checks++<12&&modal.open)timer=setTimeout(()=>run('check'),6000);
    }catch{
      action='check';button.textContent='Check status';notice.textContent='Unable to verify. Check the link and order number. If you received a prompt, check status before retrying.';
    }finally{button.disabled=false;}
  }
  button.onclick=()=>run(action);
}
window.addEventListener('hashchange',checkout);
checkout();
