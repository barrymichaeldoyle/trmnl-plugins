#!/usr/bin/env node
// Draws every review case in all four views on every screen shape TRMNL
// supports, in both orientations, and fails when anything is cut off. The
// fitting script in src/shared.liquid is what makes one recipe fit them all,
// so run this after changing it or the markup it measures.
//
//   pnpm --filter @trmnl/github-inbox run audit
//   pnpm --filter @trmnl/github-inbox run audit devices=og_png,v2 views=full cases=busy shots=yes
//   pnpm --filter @trmnl/github-inbox run audit devices=frame palettes=color-6a ink=yes shots=yes
//
// scripts/devices.json is one entry per distinct shape from
// https://trmnl.com/api/models (width and height in CSS px, with the size and
// density classes TRMNL gives the screen); refresh it when TRMNL adds models.
// Screens under 600 px on their long side are reported but do not fail: the
// framework's own title bar does not fit them. Results, and screenshots with
// shots=yes, go to dist/audit/.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPlugin, renderView, screenHtml, previewTiming } from '@trmnl/plugin-tools';
import { createPreviewServer } from '../../../packages/plugin-tools/src/server.js';
import { chromium } from '../../../packages/plugin-tools/node_modules/playwright/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}dist/audit`;
fs.mkdirSync(out, { recursive: true });
const plugin = await loadPlugin(root);
const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.split('=')));
const chosen = (name, all, id = entry => entry) => all.filter(entry => !args[name] || args[name].split(',').includes(id(entry)));
const devices = chosen('devices', JSON.parse(fs.readFileSync(new URL('./devices.json', import.meta.url), 'utf8')), device => device.id);
const cases = chosen('cases', plugin.config.review.cases, entry => entry.id);
const views = chosen('views', ['full', 'half_horizontal', 'half_vertical', 'quadrant']);
// Colour palettes, as the class TRMNL adds to the screen: palettes=color-6a,color-3bwr. ink=yes draws them in the framework's likeness of real e-ink. dark=yes puts the device itself in dark mode.
const palettes = args.palettes ? args.palettes.split(',') : [''];
const jobs = palettes.flatMap(palette => devices.flatMap(device => [false, true].flatMap(portrait => views.flatMap(view => cases.map(entry => ({ palette, device, portrait, view, entry }))))));
const total = jobs.length;
if (!total) throw new Error('Those options match no device, view or review case, so there is nothing to draw.');
const app = createPreviewServer(root);
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true });
const results = [];

// Runs in the page: what is drawn outside the layout's content box.
const inspect = () => {
  const layout = document.querySelector('.view .layout');
  const drawn = element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
  const bounds = layout.getBoundingClientRect();
  const style = getComputedStyle(layout);
  const scale = bounds.height / layout.offsetHeight || 1;
  const top = bounds.top + parseFloat(style.paddingTop) * scale;
  const bottom = bounds.bottom - parseFloat(style.paddingBottom) * scale;
  const left = bounds.left + parseFloat(style.paddingLeft) * scale;
  const right = bounds.right - parseFloat(style.paddingRight) * scale;
  const outside = element => { const box = element.getBoundingClientRect(); return box.bottom > bottom + 1 || box.right > right + 1 || box.left < left - 1 || box.top < top - 1; };
  const rows = [...layout.querySelectorAll('[data-row]')];
  const leaves = [...layout.querySelectorAll('span,p,img')].filter(drawn);
  const headings = [...layout.querySelectorAll('[data-group-header]')].filter(drawn);
  const bar = document.querySelector('.title_bar');
  const edge = bar ? bar.getBoundingClientRect() : null;
  return {
    rows: rows.length,
    shown: rows.filter(drawn).length,
    cut: leaves.filter(outside).map(element => element.textContent.trim().slice(0, 30) || element.tagName).slice(0, 4),
    empty: !drawn(layout) || !leaves.length,
    groups: headings.length,
    bare_headings: headings.filter(heading => ![...heading.closest('[data-group]').querySelectorAll('[data-row]')].some(drawn)).length,
    // A title that runs on to a second line.
    wrapped: [...layout.querySelectorAll('[data-k~="title"]')].filter(drawn).filter(title => title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight) * 1.6).length,
    // A heading drawn as a tab beside its line had room for all its words.
    short_tabs: headings.filter(heading => heading.closest('[data-tab]') && !heading.classList.contains('w--full') && /(\.\.\.|…)$/.test(heading.textContent)).length,
    bar_cut: bar ? [...bar.querySelectorAll('span,img')].filter(drawn).filter(element => element.getBoundingClientRect().right > edge.right + 1 || element.scrollWidth > element.clientWidth + 1).length : 0,
    spare: Math.round((bottom - Math.max(top, ...leaves.map(element => element.getBoundingClientRect().bottom))) / scale),
    error: layout.getAttribute('data-fit-error'),
  };
};

async function worker() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { palette, device, portrait, view, entry } = job;
    const id = `${palette ? `${palette}-` : ''}${device.id}-${portrait ? 'portrait' : 'landscape'}-${view}-${entry.id}`;
    const width = portrait ? device.height : device.width;
    const height = portrait ? device.width : device.height;
    const options = { data: plugin.fixtures[entry.fixture], fields: entry.fields ?? {}, model: device.size === 'lg' ? 'v2' : 'og', portrait, ...previewTiming(plugin, entry.fixture) };
    // The preview shell knows two models; any other screen is described the
    // way TRMNL does it, with classes and the framework's size variables.
    const classes = `screen screen--${device.id} screen--${device.size} screen--density-${device.density} screen--${Math.min(device.bit_depth, 4)}bit${portrait ? ' screen--portrait' : ''}${palette ? ` screen--${palette}` : ''}${palette && args.ink === 'yes' ? ' screen--preview-colors' : ''}${args.dark === 'yes' ? ' screen--dark-mode' : ''}`;
    const variables = `--screen-w-original:${device.width}px;--screen-h-original:${device.height}px;--screen-w:${width}px;--screen-h:${height}px;--pixel-ratio:${device.pixel_ratio};--dither-pixel-ratio:${device.density === '2x' ? 2 : 1};--device-ui-scale:${device.ui_scale};--gap-scale:${device.gap_scale}`;
    const html = screenHtml(await renderView(plugin, view, options), view, plugin.settings.framework_version, true, options)
      .replace(/<div class="screen [^"]*">/, `<div class="${classes}">`)
      .replace('</head>', `<style>.trmnl .screen.screen.screen{${variables}}</style></head>`);
    const context = await browser.newContext({ viewport: { width: Math.round(width * device.pixel_ratio), height: Math.round(height * device.pixel_ratio) } });
    await context.route('**/audit', route => route.fulfill({ contentType: 'text/html', body: html }));
    const page = await context.newPage();
    try {
      await page.goto(`${origin}/audit`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.TRMNL_PLUGINS_READY === true, null, { timeout: 15000 });
      await page.waitForTimeout(250);
      const wrong = found => Boolean(found.empty || found.cut.length || found.bare_headings || found.short_tabs || found.wrapped || found.bar_cut || found.error);
      const look = async () => {
        const found = await page.evaluate(inspect);
        if (!found.error) found.error = await page.evaluate(() => document.querySelector('[data-paint-error]')?.getAttribute('data-paint-error') ?? null);
        return found;
      };
      let found = await look();
      // The framework can still be on its own pass: the same page gets one more look before it fails.
      const late = wrong(found);
      if (late) { await page.waitForTimeout(1500); found = await look(); }
      const failed = wrong(found);
      if (late && !failed) found.settled_late = true;
      results.push({ id, device: device.id, width, height, portrait, view, case: entry.id, tiny: Math.max(width, height) < 600, failed, ...found });
      if (args.shots === 'yes') await page.screenshot({ path: `${out}/${id}.png` });
    } catch (error) {
      results.push({ id, device: device.id, width, height, portrait, view, case: entry.id, tiny: false, failed: true, error: String(error).slice(0, 200) });
    }
    await context.close();
    if (results.length % 500 === 0) console.error(`${results.length} of ${total}`);
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
await browser.close();
await app.close();

fs.writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 1));
const failures = results.filter(result => result.failed && !result.tiny);
const tiny = results.filter(result => result.failed && result.tiny);
// Rows left out while a whole row's height stays empty would mean the fit is too cautious.
const wasted = results.filter(result => !result.failed && result.rows > result.shown && result.spare > 70);
const late = results.filter(result => result.settled_late).length;
if (late) console.log(`${late} screens were still being laid out at first and came right on a second look.`);
console.log(`${results.length} screens drawn: ${failures.length} with something cut off, ${tiny.length} more on screens under 600 px, ${wasted.length} leaving room unused.`);
for (const result of failures.slice(0, 40)) console.log(`  ${result.id} ${result.width}x${result.height}: ${result.error ?? (result.empty ? 'nothing drawn' : result.cut.join(' | ') || (result.bar_cut ? 'title bar' : result.short_tabs ? 'heading tab cut short' : result.wrapped ? 'title on two lines' : 'heading without rows'))}`);
for (const result of wasted.slice(0, 10)) console.log(`  unused: ${result.id} shows ${result.shown} of ${result.rows} rows with ${result.spare} px spare`);
if (failures.length) process.exitCode = 1;
