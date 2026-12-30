"""SYNTHETIC DATA ONLY. Screenshots of the Daily Blend heads-up disclosure for five invented scenarios, desktop and
phone side by side, closed and opened. Renders tests/fixtures/impact/disclosure.html, which uses the real
impact-flags.js. No network requests beyond the local file server."""
import functools,http.server,sys,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[1];OUT=Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'tests/out/impact-disclosure';OUT.mkdir(parents=True,exist_ok=True)
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT)))
threading.Thread(target=srv.serve_forever,daemon=True).start()
SCEN=['valley','widespread','mixed','rain','gusts','missing'];W={'desktop':1280,'phone':390}
with sync_playwright() as p:
 b=p.chromium.launch();shots={}
 for s in SCEN:
  for name,w in W.items():
   pg=b.new_page(viewport={'width':w,'height':240},device_scale_factor=2)
   errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.on('requestfailed',lambda r:errors.append(r.url))
   pg.goto(f'http://127.0.0.1:{srv.server_port}/tests/fixtures/impact/disclosure.html?s={s}');pg.wait_for_selector('body[data-ready="1"]')
   assert not errors,errors
   assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'{s} {name} overflows'
   tog=pg.locator('.impact-toggle')
   if tog.count():
    # desktop: one line; phone: wraps at normal word breaks, at most three lines, never clipped (heads-up#76, Dec 8: no ellipsis on the hazard word)
    assert tog.count()==1 and pg.locator('.impact-flags').bounding_box()['height']<=(30 if name=='desktop' else 54),(s,name,pg.locator('.impact-flags').bounding_box())
    assert pg.evaluate("(()=>{const l=document.querySelector('.impact-line');return l.scrollWidth<=l.clientWidth+1||getComputedStyle(l).display==='inline'})()"),(s,name,'closed line clipped')
    closed=pg.locator('.impact-flags').text_content()
    assert '?' not in closed and 'G:' not in closed and not any(c in closed for c in ['CVG','LUK','HAO','MWO']),closed
   pg.screenshot(path=str(OUT/f'{s}-{name}-closed.png'),full_page=True)
   if tog.count():
    tog.focus();pg.keyboard.press('Enter');assert tog.get_attribute('aria-expanded')=='true' and pg.locator('.impact-detail').is_visible()
    assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'{s} {name} open overflows'
   pg.screenshot(path=str(OUT/f'{s}-{name}-open.png'),full_page=True);pg.close()
  for w in [360,375]:  # narrow phones: the table must fit and the closed line must stay within two lines
   pg=b.new_page(viewport={'width':w,'height':240});pg.goto(f'http://127.0.0.1:{srv.server_port}/tests/fixtures/impact/disclosure.html?s={s}');pg.wait_for_selector('body[data-ready="1"]')
   assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'{s} {w} overflows'
   if pg.locator('.impact-toggle').count(): assert pg.locator('.impact-flags').bounding_box()['height']<=54,(s,w,pg.locator('.impact-flags').bounding_box())
   pg.close()
 # the longest closed label impact-flags.js produces (tests/impact-disclosure.test.js, nearVis), kept in full on narrow phones:
 # all of its words render, within three lines, unclipped, and the table still fits
 for w in [360,375,390]:
  pg=b.new_page(viewport={'width':w,'height':240});pg.goto(f'http://127.0.0.1:{srv.server_port}/tests/fixtures/impact/disclosure.html?s=mixed');pg.wait_for_selector('body[data-ready="1"]')
  r=pg.evaluate("""()=>{const it=document.querySelector('.impact-line .impact-item');it.textContent='Low AM visibility nearby';
   const l=document.querySelector('.impact-line'),rg=document.createRange();rg.selectNodeContents(l);
   return {text:it.innerText.replace(/\\s+/g,' ').trim(),lines:new Set([...rg.getClientRects()].map(x=>Math.round(x.top))).size,h:document.querySelector('.impact-flags').getBoundingClientRect().height,
    fits:document.documentElement.scrollWidth<=innerWidth+1,inline:getComputedStyle(l).display==='inline'}}""")
  assert r['text']=='Low AM visibility nearby' and r['inline'] and 1<=r['lines']<=3 and r['h']<=54 and r['fits'],(w,r)
  pg.close()
 b.close()
srv.shutdown()
# side by side: desktop | phone, closed on top, opened below
for s in SCEN:
 ims=[[Image.open(OUT/f'{s}-{n}-{st}.png') for n in W] for st in ['closed','open']]
 scale=lambda im,h: im
 cw=[max(r[i].width for r in ims) for i in range(2)];rh=[max(i.height for i in r) for r in ims]
 canvas=Image.new('RGB',(sum(cw)+60,sum(rh)+60),'white');y=20
 for r,h in zip(ims,rh):
  x=20
  for i,im in enumerate(r):canvas.paste(im,(x,y));x+=cw[i]+20
  y+=h+20
 canvas.save(OUT/f'{s}-side-by-side.png')
print('impact disclosure fixture screenshots:',', '.join(SCEN),'->',OUT)
