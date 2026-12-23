"""Exercise the real dashboard birthday notice with isolated local member fixtures."""
import argparse
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BUILD = r"""
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import autoprefixer from 'autoprefixer';
const output = process.argv[1];
await build({
  stdin: {resolveDir: process.cwd(), loader: 'jsx', contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import DashboardView from './src/views/DashboardView';
    import ClientsView from './src/views/ClientsView';
    import { mapMemberRecords } from './src/utils/cloudMappers';
    const root = createRoot(document.getElementById('root'));
    window.birthdayFixtures = [
      {id: 1, member_number: 12, name: 'Ana Pérez', birth_date: '1990-11-25'},
      {id: 2, member_number: 30, name: 'Bruno Gómez', birth_date: '25/11/1985'},
      {id: 3, member_number: 45, name: 'Carla López', birth_date: '1980-11-26'},
      {id: 4, name: 'Otro mes', birth_date: '1990-10-25'},
      {id: 5, name: 'Inactivo', birth_date: '1990-11-25', is_active: false},
      {id: 6, name: 'Socio test', birth_date: '1990-11-25'},
      {id: 7, name: 'Sin fecha'},
      {id: 8, name: 'Fecha inválida', birth_date: '1990-02-30'},
      {id: 9, name: 'Futura', birth_date: '2099-11-25'},
    ];
    const noop = () => {};
    function Harness({ data }) {
      const [activeTab, setActiveTab] = useState('dashboard');
      const [navigationRequest, setNavigationRequest] = useState(null);
      const navigate = (tab, payload = {}) => {
        window.navigatedTo = tab;
        window.navigationPayload = payload;
        if (tab === 'clients') setNavigationRequest(previous => ({token:(previous?.token || 0)+1, memberId:payload.memberId ?? null}));
        setActiveTab(tab);
      };
      window.requestBirthdayMember = memberId => navigate('clients', {memberId});
      return <>
        <div hidden={activeTab !== 'dashboard'} style={{height:'100%'}}><DashboardView {...data} onNavigate={navigate} /></div>
        <div hidden={activeTab !== 'clients'} style={{height:'100%'}}>
          <button onClick={() => setActiveTab('dashboard')}>Volver al dashboard</button>
          <ClientsView {...data} navigationRequest={navigationRequest} addMember={noop} updateMember={noop} deleteMember={noop} checkExpirations={noop} />
        </div>
      </>;
    }
    window.showBirthdayDashboard = (patch = {}) => {
      const props = {currentUser: {role: 'owner'}, openingBalance: 0, transactions: [],
        dailyLogs: [], inventory: [], expenses: [], members: window.birthdayFixtures, ...patch};
      props.members = JSON.parse(JSON.stringify(mapMemberRecords(props.members)));
      root.render(<Harness data={props} />);
    };
    window.showBirthdayDashboard();
  `},
  bundle: true, outfile: path.join(output, 'harness.js'), format: 'iife', loader: {'.jpg': 'dataurl'},
  define: {'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}'},
  plugins: [{name: 'isolated-fixtures', setup(build) {
    build.onResolve({filter: /supabase\/client(?:\.js)?$/}, () => ({path: 'cloud', namespace: 'fixture'}));
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export const supabase = {};'}));
  }}],
});
const styles = await fs.readFile('src/index.css', 'utf8');
const css = await postcss([tailwind(), autoprefixer]).process(styles, {from: 'src/index.css'});
await fs.writeFile(path.join(output, 'base.css'), css.css);
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def checks(page, url, artifacts):
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url, wait_until='networkidle')
    notice = page.get_by_role('region', name='Cumpleaños de hoy', exact=True)
    expect(notice).to_be_visible()
    expect(notice.get_by_role('listitem')).to_have_count(2)
    expect(notice).to_contain_text('Ana Pérez')
    expect(notice).to_contain_text('#0012')
    expect(notice).to_contain_text('Bruno Gómez')
    for excluded in ['Inactivo', 'Socio test', 'Futura', 'Carla López']:
        expect(notice.get_by_text(excluded, exact=True)).to_have_count(0)
    ana = notice.get_by_role('button', name='Abrir ficha de Ana Pérez, socio #0012', exact=True)
    for keyboard in [False, True]:
        if keyboard:
            ana.focus()
            page.keyboard.press('Enter')
        else:
            ana.click()
        profile = page.get_by_role('region', name='Ana Pérez', exact=True)
        expect(profile).to_be_visible()
        expect(profile.get_by_text('#0012', exact=True)).to_be_visible()
        expect(profile).to_be_focused()
        assert page.evaluate('window.navigationPayload.memberId') == 1
        profile.get_by_role('button', name='Cerrar ficha del socio', exact=True).click()
        page.evaluate('window.showBirthdayDashboard()')
        expect(profile).to_have_count(0)
        page.get_by_role('button', name='Volver al dashboard', exact=True).click()
    bruno = notice.get_by_role('button', name='Abrir ficha de Bruno Gómez, socio #0030', exact=True)
    bruno.focus()
    page.keyboard.press('Space')
    expect(page.get_by_role('region', name='Bruno Gómez', exact=True)).to_be_visible()
    page.get_by_role('button', name='Cerrar ficha del socio', exact=True).click()
    page.get_by_role('button', name='Volver al dashboard', exact=True).click()
    page.evaluate("window.showBirthdayDashboard({members: window.birthdayFixtures.map(member => member.id <= 2 ? {...member, name:'Nombre compartido'} : member)})")
    notice.get_by_role('button', name='Abrir ficha de Nombre compartido, socio #0030', exact=True).click()
    shared_profile = page.get_by_role('region', name='Nombre compartido', exact=True)
    expect(shared_profile.get_by_text('#0030', exact=True)).to_be_visible()
    assert page.evaluate('window.navigationPayload.memberId') == 2
    page.evaluate('window.requestBirthdayMember(1234)')
    expect(page.locator('.member-drawer')).to_have_count(0)
    page.evaluate("window.showBirthdayDashboard({members: [...window.birthdayFixtures, {id:1234, member_number:99, name:'Registro recién cargado'}]})")
    delayed_profile = page.get_by_role('region', name='Registro recién cargado', exact=True)
    expect(delayed_profile).to_be_visible()
    delayed_profile.get_by_role('button', name='Cerrar ficha del socio', exact=True).click()
    page.get_by_role('button', name='Volver al dashboard', exact=True).click()
    page.evaluate('window.showBirthdayDashboard()')
    print('PASS: exact profiles by click/Enter/Space, repeated opening, shared names, focus and delayed member loading')
    page.get_by_role('button', name='Mes', exact=True).click()
    expect(notice.get_by_role('listitem')).to_have_count(2)
    notice.get_by_role('button', name='Ver socios', exact=True).click()
    assert page.evaluate('window.navigatedTo') == 'clients'
    expect(page.locator('.member-drawer')).to_have_count(0)
    page.get_by_role('button', name='Volver al dashboard', exact=True).click()
    page.screenshot(path=str(artifacts / 'birthday-dashboard-light.png'))
    print('PASS: today only, test/inactive exclusion, member numbers, independent sales filter and navigation')

    page.evaluate("window.showBirthdayDashboard({members: window.birthdayFixtures.filter(member => member.id !== 1)})")
    expect(notice.get_by_role('listitem')).to_have_count(1)
    expect(notice.get_by_text('Ana Pérez', exact=True)).to_have_count(0)
    page.evaluate("window.showBirthdayDashboard({members: []})")
    expect(notice).to_have_count(0)
    page.evaluate("window.showBirthdayDashboard({currentUser: {role:'seller', effectivePermissions:{'clients.view':false, 'dashboard.view':true, 'dashboard.filter.day':true}}})")
    expect(notice).to_have_count(0)
    page.evaluate('window.showBirthdayDashboard({isLoading: true})')
    expect(notice).to_be_visible()
    expect(page.get_by_text('Cargando panel', exact=True)).to_be_visible()
    page.evaluate("window.showBirthdayDashboard({emptyStateMessage: 'Sin conexión ni historial en caché'})")
    expect(notice).to_be_visible()
    expect(page.get_by_text('Dashboard no disponible', exact=True)).to_be_visible()
    page.evaluate('window.showBirthdayDashboard()')
    print('PASS: member updates, empty/permission states and cached birthdays during loading/offline states')

    for theme in ['light', 'dark']:
        page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
        for width, height in [(1366, 768), (1024, 600), (390, 720)]:
            page.set_viewport_size({'width': width, 'height': height})
            expect(notice).to_be_visible()
            assert notice.evaluate('(element) => element.scrollWidth <= element.clientWidth'), 'Notice overflow'
            page.keyboard.press('Tab')
            notice.get_by_role('button', name='Ver socios', exact=True).focus()
            expect(notice.get_by_role('button', name='Ver socios', exact=True)).to_be_focused()
            assert notice.get_by_role('button', name='Ver socios', exact=True).evaluate('(element) => getComputedStyle(element).outlineStyle') == 'solid'
            page.screenshot(path=str(artifacts / f'birthday-{theme}-{width}.png'))

    page.evaluate("""window.showBirthdayDashboard({members: Array.from({length:40}, (_,index) => ({
      id:index+100, member_number:index+100, name:'Socio con apellido largo ' + index, birth_date:'1990-11-25'
    }))})""")
    expect(notice.get_by_role('listitem')).to_have_count(40)
    listing = notice.get_by_role('list')
    assert listing.evaluate('(element) => element.scrollHeight > element.clientHeight')
    listing.focus()
    page.keyboard.press('End')
    page.wait_for_function("document.querySelector('.dashboard-birthday-members').scrollTop > 0")
    assert notice.evaluate('(element) => element.scrollWidth <= element.clientWidth')
    page.evaluate('window.showBirthdayDashboard()')
    print('PASS: light/dark, desktop/short/narrow layouts, visible focus and keyboard scrolling for long lists')

    page.clock.fast_forward(11 * 60 * 1000)
    expect(notice.get_by_role('listitem')).to_have_count(1)
    expect(notice).to_contain_text('Carla López')
    expect(notice.get_by_text('Ana Pérez', exact=True)).to_have_count(0)
    print('PASS: midnight replaces today birthdays without a page reload')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serve', action='store_true')
    parser.add_argument('--artifacts', type=Path)
    args = parser.parse_args()
    artifacts = args.artifacts or Path(tempfile.mkdtemp(prefix='rebu-birthdays-artifacts-'))
    artifacts.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='rebu-birthdays-ui-') as temporary:
        public = Path(temporary)
        subprocess.run(['node', '--input-type=module', '-e', BUILD, str(public)], cwd=ROOT, check=True)
        (public / 'index.html').write_text('<!doctype html><html lang="es" data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rebu - Cumpleaños</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/harness.css"><style>body,#root{min-width:0!important}#root{height:100dvh;padding:16px;background:var(--rebu-canvas)}</style><div id="root"></div><script src="/harness.js"></script></html>', encoding='utf-8')
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(public)))
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            if args.serve:
                print('FIXTURE_URL=' + url, flush=True)
                server.serve_forever()
            else:
                Thread(target=server.serve_forever, daemon=True).start()
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(headless=True)
                    try:
                        page = browser.new_page(viewport={'width':1366, 'height':768}, locale='es-AR', timezone_id='America/Argentina/Buenos_Aires')
                        page.clock.install(time=datetime(2026, 11, 26, 2, 50, tzinfo=timezone.utc))
                        errors = []
                        page.on('pageerror', lambda error: errors.append(str(error)))
                        checks(page, url, artifacts)
                        assert not errors, errors
                        print('PASS: no browser errors; screenshots:', artifacts)
                    except Exception:
                        page.screenshot(path=str(artifacts / 'failure.png'))
                        if errors:
                            print('Browser errors:', errors)
                        print('Artifacts:', artifacts)
                        raise
                    finally:
                        browser.close()
        finally:
            if not args.serve:
                server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
