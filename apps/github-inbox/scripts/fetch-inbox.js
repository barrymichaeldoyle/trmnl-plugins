#!/usr/bin/env node
// Records a real GitHub response through the same request TRMNL sends, to
// check the query and to preview your own inbox. Nothing here runs in the
// recipe.
//
//   GITHUB_TOKEN=$(gh auth token) pnpm --filter @trmnl/github-inbox fetch [--repositories owner/repo,org] [--mentions on] [--output .cache/mine.json]
//
// Any setting from src/settings.yml can be passed as --keyname value. The
// token is read from the environment only and never written. The response
// names private repositories and titles, so it goes to the ignored .cache/;
// do not commit it. Add it to plugin.config.json's fixtures locally to preview.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlugin, renderPolling } from '@trmnl/plugin-tools';

const args = process.argv.slice(2);
const flags = {};
for (let index = 0; index < args.length; index++) {
  if (!args[index].startsWith('--')) throw new Error(`Unexpected argument: ${args[index]}`);
  flags[args[index].slice(2)] = args[index + 1] === undefined || args[index + 1].startsWith('--') ? 'on' : args[++index];
}
const token = process.env.GITHUB_TOKEN;
if (!token) throw new Error('Set GITHUB_TOKEN to a GitHub personal access token, for example GITHUB_TOKEN=$(gh auth token).');
const { output, ...chosen } = flags;

const plugin = await loadPlugin(fileURLToPath(new URL('..', import.meta.url)));
// Optional text fields start empty here, as they do in a new install.
const blank = Object.fromEntries(plugin.settings.custom_fields.filter(field => field.optional).map(field => [field.keyname, '']));
const request = await renderPolling(plugin, { fields: { ...blank, ...chosen, github_token: token } });
const response = await fetch(request.urls[0], { method: request.verb, headers: request.headers, body: request.body });
const result = await response.json();
console.log(`${request.verb} ${request.urls[0]} → ${response.status}`);
for (const [name, query] of Object.entries(JSON.parse(request.body).variables)) if (name !== 'n') console.log(`  ${name}: ${query} → ${result.data?.[name]?.issueCount ?? 'no result'}`);
for (const error of result.errors ?? []) console.log(`  error: ${error.type ?? ''} ${error.message}`);
if (result.message) console.log(`  ${result.message}`);
if (result.data?.rateLimit) console.log(`  rate limit remaining: ${result.data.rateLimit.remaining}`);

const path = output ?? `.cache/recorded-${new Date().toISOString().slice(0, 10)}.json`;
const target = fileURLToPath(new URL(`../${path}`, import.meta.url));
await mkdir(dirname(target), { recursive: true });
await writeFile(target, JSON.stringify(result, null, 2) + '\n');
console.log(`Wrote ${path} (polled ${new Date().toISOString()}).`);
