"""Chromium product checks. No personal files or third-party fixtures."""
from contextlib import contextmanager
from datetime import datetime, timedelta
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import shutil
import subprocess
from hashlib import sha256
import sys

from playwright.sync_api import sync_playwright, expect
from release import ROOT, WEB, stage

@contextmanager
def site(live):
    if live:
        yield 'https://loaff123.github.io/peakspan/'
        return
    with TemporaryDirectory() as temp:
        stage(Path(temp)/'peakspan')
        handler = partial(SimpleHTTPRequestHandler, directory=temp)
        with ThreadingHTTPServer(('127.0.0.1',0), handler) as server:
            thread=Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                yield f'http://127.0.0.1:{server.server_port}/peakspan/'
            finally:
                server.shutdown()
                thread.join()


def exercise(browser, url, dest, width, height):
    page = browser.new_page(viewport=dict(width=width,height=height))
    page.set_default_timeout(12000)
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('requestfailed', lambda r: errors.append(r.url))
    page.on('console',lambda x: errors.append(x.text) if x.type in ['warning','error'] else None)
    page.on('response',lambda r: errors.append(r.url) if r.status>=400 else None)
    page.on('request',lambda r: requests.append((r.method,r.url)))

    def fits():
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
    def download(name):
        with page.expect_download() as pending:
            page.click('#save')
        assert pending.value.suggested_filename==name
        assert pending.value.path().read_bytes()==(dest/'cli'/name).read_bytes()
    def upload(name, raw):
        page.set_input_files('#file',dict(name=name,mimeType='text/csv',buffer=raw))

    page.goto(url)
    page.wait_for_selector('#marker',state='attached')
    page.reload()
    expect(page.locator('#best')).to_have_text('396.567 kW')
    expect(page.locator('#required')).to_have_text('465.791 kWh')
    expect(page.locator('#comparisonText')).to_contain_text('370.367 kWh')
    expect(page.locator('#bound')).to_contain_text('500.003 kWh')
    expect(page.get_by_role('spinbutton',name='Grid target')).to_have_count(1)
    expect(page.locator('html')).to_have_attribute('lang','en')
    fits()
    page.screenshot(path=dest/f'en-{width}.png',full_page=True)
    download('target.csv')
    page.focus('#spike')
    page.keyboard.press('Space')
    expect(page.locator('#spike')).to_be_focused()
    expect(page.locator('#readout')).to_contain_text('628.720 kW')
    page.focus('#cursor')
    page.keyboard.press('ArrowRight')
    expect(page.locator('#readout')).to_contain_text('2018-11-22 09:45')
    page.click('#span')
    page.click('#lang')
    expect(page.locator('html')).to_have_attribute('lang','zh-CN')
    expect(page.locator('#readout')).to_contain_text('2018-01-18 10:00')
    expect(page.get_by_role('button',name='导出模拟调度')).to_have_count(1)
    page.evaluate('scrollTo(0,0)')
    fits()
    page.screenshot(path=dest/f'zh-{width}.png',full_page=True)
    page.click('#apply')
    expect(page.locator('#capW')).to_have_value('396.567')
    expect(page.locator('#fit')).to_have_text('足够')
    page.fill('#capW','396.566')
    expect(page.locator('#fit')).to_have_text('容量不足')
    expect(page.locator('#exportNote')).to_contain_text('增容')
    page.fill('#capW','20')
    expect(page.locator('#reason')).to_contain_text('功率')
    download('dispatch.csv')
    page.fill('#powerW','650')
    expect(page.locator('#reason')).to_contain_text('周期')
    page.fill('#capW','1.0001')
    expect(page.locator('#error')).to_be_visible()
    expect(page.locator('#save')).to_be_hidden()
    page.click('#defaults')
    expect(page.locator('#fit')).to_have_text('足够')
    before=len(requests)
    upload('long-'+'x'*130+'.csv',(ROOT/'examples/seam.csv').read_bytes())
    expect(page.locator('#peak')).to_have_text('2.000 kW')
    fits()
    for key,value in dict(capW=1,powerW=1,capacityWh=0.5,chargePct=100,dischargePct=100).items():
        page.fill('#'+key,str(value))
    expect(page.locator('#reason')).to_contain_text('跨周期')
    expect(page.locator('#required')).to_have_text('0.500 kWh')
    origin=datetime(2026,1,1)
    long='end,wh\n'+''.join(f'{origin+timedelta(minutes=15*(i+1)):%Y-%m-%dT%H:%M},{v}\n'
                            for i,v in enumerate([0]*60+[500]*120+[0]*60))
    upload('long.csv',long.encode())
    expect(page.locator('#window')).to_have_text('1 / 2')
    page.click('#next')
    expect(page.locator('#readout')).to_contain_text('2026-01-02 15:00')
    page.click('#prev')
    expect(page.locator('#readout')).to_contain_text('2026-01-01 15:00')
    upload('small.csv',b'end,wh\n2025-01-01T00:15,374\n2025-01-01T00:30,0')
    expect(page.locator('#chart')).to_contain_text('1.496')
    upload('damaged.csv',(ROOT/'examples/damaged.csv').read_bytes())
    expect(page.locator('#error')).to_be_visible()
    expect(page.locator('#save')).to_be_hidden()
    upload('zero.csv',b'end,wh\n2025-01-01T00:00,0\n')
    expect(page.locator('#best')).to_have_text('0.000 kW')
    page.click('#reset')
    expect(page.locator('#peak')).to_have_text('628.720 kW')
    assert requests[before:]==[],requests[before:]
    for name in WEB:
        if name=='.nojekyll':
            continue
        data=page.evaluate("""async name=>{
            const r=await fetch(name,{cache:'no-store'})
            if(!r.ok) throw Error(name)
            return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())))
        }""",name)
        assert bytes(data)==sha256((ROOT/name).read_bytes()).digest(),name
    assert not errors,errors
    assert all(m=='GET' and u.startswith(url) for m,u in requests),requests
    page.close()
    print('PASS',width,height,'assets, layout, keyboard, language, blockers, file privacy, downloads')


if __name__=='__main__':
    output=Path(sys.argv[1]).resolve()
    output.mkdir(parents=True)
    subprocess.run(['node','cli.mjs','demo','--out',output/'cli'],cwd=ROOT,
                   check=True,stdout=subprocess.DEVNULL)
    with site('--live' in sys.argv) as base, sync_playwright() as p:
        with p.chromium.launch(executable_path=shutil.which('chromium')) as b:
            print(base,b.version)
            for view in [(1366,900),(390,844),(320,720),(768,1024)]:
                exercise(b,base,output,*view)
