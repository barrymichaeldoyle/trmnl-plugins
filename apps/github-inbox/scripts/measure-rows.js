#!/usr/bin/env node
// Measures how many rows fit in every view on the two TRMNL models, to set
// CAPACITY in src/transform.js. Those figures decide what the markup shows
// before the fitting script in shared.liquid runs, which then measures the
// real screen; scripts/audit-devices.js checks that on every device. The two
// small views keep each row to one line, so their two figures match. It
// renders the busy fixture as one ungrouped list with the
// row allowance wide open, in the review browser, and counts the lines of rows
// that lie wholly inside the view on each device and orientation.
//
//   pnpm --filter @trmnl/github-inbox measure
//
// Copy each row of the table into CAPACITY (the 2-bit TRMNL OG matches the
// 1-bit one); the figures are lines and tenths of a line. Run it again after changing row markup or type sizes.
import { fileURLToPath } from 'node:url';
import { loadPlugin, renderView, screenHtml, previewTiming } from '@trmnl/plugin-tools';
import { createPreviewServer } from '../../../packages/plugin-tools/src/server.js';
import { reviewScreens } from '../../../packages/plugin-tools/src/review.js';
import { chromium } from '../../../packages/plugin-tools/node_modules/playwright/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const plugin = await loadPlugin(root);
// Open every allowance so the page, not the transform, decides what fits.
const swap = (text, pattern, replacement) => {
  if (!pattern.test(text)) throw new Error(`${pattern} was not found in src/transform.js.`);
  return text.replace(pattern, replacement);
};
let open = swap(plugin.transform, /const CAPACITY = \{[\s\S]*?\n\};/, 'const CAPACITY = new Proxy({}, { get: () => [[40, 40, 40, 40], [40, 40, 40, 40]] });');
open = swap(open, /const GROUP_LIMIT = \d+;/, 'const GROUP_LIMIT = 40;');
open = swap(open, /const EMIT_LIMIT = \d+;/, 'const EMIT_LIMIT = 40;');
const wide = { ...plugin, transform: open };
// Forty rows from the busy fixture's sections.
const LONG = 'Return a conflict when a booking overlaps an existing hold'.padEnd(60, '.');
const data = structuredClone(plugin.fixtures.busy);
const nodes = Object.values(data.data).flatMap(section => section?.nodes ?? []);
data.data = { viewer: data.data.viewer, reviews: { issueCount: 40, nodes: nodes.slice(0, 40).map((node, index) => ({ ...node, number: index + 1, title: LONG })) } };

const app = createPreviewServer(root);
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({ headless: true });
const TWO = 'status,repo,age,author';
const ONE = 'status,age';
const cases = [['two lines', { details: TWO }], ['one line', { details: ONE }]];
// A second pass gives every row its own heading (one repository each), to
// show what a heading costs: the height of a heading with its row, in lines, − 1.
const headed = structuredClone(data);
headed.data.reviews.nodes.forEach((node, index) => { node.repository = { nameWithOwner: `northwind/service-${index + 1}` }; });
const table = {};
const costs = {};
for (const screen of reviewScreens().filter(screen => screen.model !== 'ogv2')) {
  for (const [lines, fields] of cases) {
    const key = `${screen.view} · ${lines}`;
    const column = `${screen.model} ${screen.portrait ? 'portrait' : 'landscape'}`;
    const plain = await measure(screen, data, { group_by: 'none', ...fields });
    (table[key] ??= {})[column] = plain.fits;
    const pairs = await measure(screen, headed, { group_by: 'repository', max_items: 1, ...fields });
    (costs[key] ??= {})[column] = pairs.block && plain.pitch ? (pairs.block / plain.pitch - 1).toFixed(2) : 'none';
  }
}
await browser.close();
await app.close();
console.log('Rows that fit (CAPACITY):');
console.table(table);
console.log('Lines one heading costs (HEADING):');
console.table(costs);

async function measure(screen, response, fields) {
  const options = { data: response, fields, model: screen.model, portrait: screen.portrait, ...previewTiming(plugin, 'busy') };
  // The fitting script is left out: these figures are what the markup shows before it runs.
  const markup = (await renderView(wide, screen.view, options)).replace(/<script>[\s\S]*?<\/script>/g, '');
  const html = screenHtml(markup, screen.view, plugin.settings.framework_version, true, options);
  const context = await browser.newContext({ viewport: { width: screen.width, height: screen.height }, deviceScaleFactor: 1 });
  await context.route('**/measure', route => route.fulfill({ contentType: 'text/html', body: html }));
  const page = await context.newPage();
  await page.goto(`${origin}/measure`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => window.TRMNL_PLUGINS_READY === true, null, { timeout: 15000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const result = await page.evaluate(() => {
    const layout = document.querySelector('.layout');
    const bounds = layout.getBoundingClientRect();
    // Rows may use the content box only: the padding under it is not room.
    const bottom = bounds.bottom - parseFloat(getComputedStyle(layout).paddingBottom) * (bounds.height / layout.offsetHeight || 1);
    const rows = [...document.querySelectorAll('[data-row]')].map(row => row.getBoundingClientRect()).filter(box => box.height > 0);
    const inside = rows.filter(box => box.top >= bounds.top - 1 && box.bottom <= bottom + 1 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1);
    // Paired rows share a line, so lines are counted by where rows start. The
    // figure is fractional: the height left under the first row, in lines.
    const tops = [...new Set(rows.map(box => Math.round(box.top)))].sort((x, y) => x - y);
    const whole = new Set(inside.map(box => Math.round(box.top))).size;
    if (tops.length < 2 || !whole) return { fits: whole, shown: tops.length, heading: 0 };
    const headers = [...document.querySelectorAll('[data-group-header]')].map(header => header.getBoundingClientRect()).filter(box => box.height > 0);
    const pitch = headers.length > 1 ? null : tops[1] - tops[0];
    if (pitch === null) return { fits: whole, shown: tops.length, block: headers[1].top - headers[0].top };
    const gap = pitch - rows[0].height;
    return { fits: Math.floor(((bottom - tops[0] + gap) / pitch) * 10) / 10, shown: tops.length, pitch };
  });
  await context.close();
  return result;
}
