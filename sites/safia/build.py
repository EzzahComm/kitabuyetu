from pathlib import Path
import json,html
from playwright.sync_api import sync_playwright
items=json.loads(Path('catalog.json').read_text())
base='https://safiainnerwheelclub.kitabuyetu.co.ke/'
template=Path('index.html').read_text()
shapes=[
'<path fill="#faf8ef" d="M183 60L246 34H354L417 60L481 167L411 202L388 161V395H212V161L189 202L119 167Z"/><path fill="#263d54" d="M209 68L243 52L300 176L357 52L391 68L366 197L428 414H172L234 197Z"/><path fill="#faf8ef" d="M246 34L300 65L258 114L227 46ZM354 34L300 65L342 114L373 46Z"/><path d="M232 190H368M219 205H381M186 394H414" stroke="#d6a859" stroke-width="6"/><path d="M270 220L249 386M330 220L351 386M300 220V386" stroke="#142b42" stroke-width="6"/>',
'<path fill="url(#weave)" d="M179 62L251 33Q300 135 349 33L421 62L487 151L420 189L388 135L364 203L469 382Q300 457 131 382L236 203L212 135L180 189L113 151Z"/><path d="M236 200H364" stroke="#50243a" stroke-width="22"/><path d="M248 39Q300 145 352 39M143 371Q300 437 457 371" fill="none" stroke="#fdd282" stroke-width="9"/>',
'<path fill="url(#weave)" d="M166 81L250 44H350L434 81L505 190L421 232L397 190V393Q300 430 203 393V190L179 232L95 190Z"/><path fill="#153e45" d="M244 37H356L380 65L353 147L300 83L247 147L220 65Z"/><path d="M300 83V412M326 170H383V221L355 238L326 221Z" stroke="#143e42" stroke-width="12" fill="none"/><path stroke="#ffe4a5" stroke-width="6" stroke-dasharray="6 36" d="M300 125V392"/>',
'<ellipse fill="#673c2e" cx="300" cy="383" rx="186" ry="22"/><path fill="url(#weave)" d="M142 91H458L551 214L512 391L405 354H195L88 391L49 214Z"/><path d="M49 214H551L512 391L405 354H195L88 391Z" fill="#310916" opacity=".24"/><path d="M68 233H532M118 365L182 245M482 365L418 245" stroke="#ffc779" stroke-width="9"/>',
'<g transform="rotate(-12 300 230)"><path stroke="#a16b3d" stroke-width="33" stroke-dasharray="3 5" d="M110 102V358M490 102V358"/><rect x="110" y="100" width="380" height="260" fill="url(#weave)"/><path d="M140 100V360M460 100V360" stroke="#f3c676" stroke-width="20"/></g>']
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 t=b.new_page(viewport={'width':1200,'height':630})
 for (key,name,cat,desc),shape,bg,fg in zip(items,shapes,['#e1e6e3','#fae1c9','#d5e7e1','#f4dfd7','#ebe0c8'],['#253d57','#b53e24','#006c68','#92304a','#5b4144']):
  svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 460"><defs><pattern id="weave" patternUnits="userSpaceOnUse" width="54" height="54"><rect width="54" height="54" fill="{fg}"/><path d="M27 2L52 27L27 52L2 27Z" fill="none" stroke="#ffca75" stroke-width="3"/><circle cx="27" cy="27" r="10" fill="#ffb556"/><circle cx="27" cy="27" r="5" fill="{fg}"/><circle r="8" fill="#fff2ce"/></pattern></defs><rect width="600" height="460" fill="{bg}"/><g style="filter:drop-shadow(3px 12px 9px #45231533)">{shape}</g></svg>'''
  Path(key+'.svg').write_text(svg)
  t.set_content(f'<body style="margin:0;background:{bg};display:flex;align-items:center;height:630px;color:#631f39"><div style="width:470px;padding-left:65px;font: bold 23px Arial;letter-spacing:2px">MALAKISI · KENYA<h1 style="font:86px/1 Georgia;letter-spacing:-4px;margin:35px 0">{name}</h1><div style="font:30px Georgia;letter-spacing:0">Inner Wheel Club of Safia</div><p style="font:18px Arial">Illustrated example</p></div><div style="width:660px">{svg}</div></body>')
  t.screenshot(path=key+'.jpg',quality=85)
  page=template.replace('Inner Wheel Club of Safia · Malakisi shop',name+' | Inner Wheel Club of Safia').replace(base+'hero.webp',base+key+'.jpg').replace('og:url" content="'+base+'"','og:url" content="'+base+key+'.html"').replace('Explore the work of women in Malakisi, from school uniforms to table linens.',html.escape(desc))
  Path(key+'.html').write_text(page)
