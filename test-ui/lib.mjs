import { createRequire } from 'node:module';
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
const { chromium } = createRequire('/opt/npm-tools/')('playwright');
export const HOME = '/home/claude/cshome', WS = HOME + '/ws', NEW = process.env.CODE === '151',
  CS = `/home/claude/${NEW ? 'cs151' : 'cs'}/node_modules/code-server/out/node/entry.js`, NODE = NEW ? '/home/claude/node24/node_modules/node/bin/node' : 'node';
const env = { ...process.env, HOME, TZ: 'America/New_York' };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function start({ settings = {}, org, install = true } = {}) {
  try { execFileSync('pkill', ['-f', 'code-server/out/node/entry.js']); } catch {}
  await sleep(500);
  fs.mkdirSync(HOME + '/.local/share/code-server/User', { recursive: true });
  fs.rmSync(HOME + '/.local/share/code-server/User/workspaceStorage', { recursive: true, force: true });
  for (const d of ['User/Backups', 'Backups', 'User/History']) fs.rmSync(HOME + '/.local/share/code-server/' + d, { recursive: true, force: true });
  fs.rmSync(HOME + '/.local/share/code-server/User/globalStorage', { recursive: true, force: true });
  fs.writeFileSync(HOME + '/.local/share/code-server/User/settings.json', JSON.stringify({ 'workbench.startupEditor': 'none', 'security.workspace.trust.enabled': false, 'vim.foldfix': true, 'remote.extensionKind': { 'vscodevim.vim': ['workspace'] }, 'workbench.colorTheme': 'Default Light Modern', 'editor.minimap.enabled': false, 'files.autoSave': 'off', 'chat.commandCenter.enabled': false, ...(process.env.GPU ? { 'editor.experimentalGpuAcceleration': 'on' } : {}), 'workbench.secondarySideBar.defaultVisibility': 'hidden', ...settings }));
  fs.mkdirSync(HOME + '/.config/orgmode', { recursive: true });
  if (org) fs.writeFileSync(HOME + '/.config/orgmode/orgmode.jsonc', org); else fs.rmSync(HOME + '/.config/orgmode/orgmode.jsonc', { force: true });
  if (install) execFileSync(NODE, [CS, '--install-extension', '/home/claude/orgcode/dist/org-workbench.vsix', '--force'], { env, stdio: 'ignore' });
  const p = spawn(NODE, [CS, '--auth', 'none', '--bind-addr', '127.0.0.1:8099', '--disable-telemetry', '--disable-update-check', WS], { env, detached: true, stdio: ['ignore', fs.openSync(HOME + '/log.txt', 'w'), fs.openSync(HOME + '/log.txt', 'a')] });
  p.unref();
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:8099/healthz')).ok) break; } catch {} await sleep(250); }
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', ...(process.env.GPU ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--ignore-gpu-blocklist', '--enable-gpu'] : [])] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, timezoneId: 'America/New_York', ...(process.env.MAC ? { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' } : {}), permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8099/?folder=' + WS);
  await page.waitForSelector('.monaco-workbench .part.statusbar', { timeout: 60000 });
  await sleep(2500);
  return { page, browser, stop: async () => { await browser.close(); try { process.kill(-p.pid); } catch {} } };
}
export const write = (f, t) => { fs.mkdirSync((WS + '/' + f).replace(/\/[^/]*$/, ''), { recursive: true }); fs.writeFileSync(WS + '/' + f, t); };
export const read = f => fs.readFileSync(WS + '/' + f, 'utf8');
export async function open(page, f, line) {
  const name = f.split('/').pop();
  for (let i = 0; ; i++) {
    try {
      await page.keyboard.press('F1'); await page.waitForSelector('.quick-input-widget input:visible', { timeout: 4000 }); await sleep(300);
      await page.keyboard.press('Backspace'); await sleep(400);
      await page.keyboard.type(f + (line ? ':' + line : ''), { delay: 12 });
      await page.waitForFunction(n => [...document.querySelectorAll('.quick-input-list .monaco-list-row')].some(r => r.textContent.includes(n)), name, { timeout: 5000 });
      await sleep(250); await page.keyboard.press('Enter');
      await page.waitForFunction(n => document.querySelector('.editor-group-container.active .tab.active')?.getAttribute('data-resource-name') === n, name, { timeout: 5000 });
      await sleep(900); return;
    } catch (e) { if (i === 3) { await page.screenshot({ path: '/tmp/open-failed.png' }); throw e; } await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await sleep(800); }
  }
}
/** "space m c i" → key presses */
export async function keys(page, s, gap = 30) {
  for (const k of s.split(' ')) {
    const n = { space: 'Space', enter: 'Enter', tab: 'Tab', esc: 'Escape', bs: 'Backspace' }[k] ?? k.replace(/^C-S-/, 'Control+Shift+').replace(/^S-/, 'Shift+').replace(/^C-/, 'Control+').replace(/^M-/, 'Alt+');
    await page.keyboard.press(n === k && /^[A-Z]$/.test(k) ? 'Shift+' + k : n); await sleep(gap);
  }
}
/** Lines on screen, top to bottom. */
export const visible = page => page.evaluate(() => [...document.querySelectorAll('.editor-group-container.active .view-lines .view-line')].map(l => [parseInt(l.style.top), l.textContent.replace(/\u00a0/g, ' ')]).sort((a, b) => a[0] - b[0]).map(x => x[1]));
export const status = page => page.evaluate(() => [...document.querySelectorAll('.part.statusbar .statusbar-item')].map(x => x.textContent.trim()).filter(Boolean).join(' | '));
export const mode = async page => (/-- (\w+( \w+)?) --/.exec(await status(page)) ?? [])[1];
