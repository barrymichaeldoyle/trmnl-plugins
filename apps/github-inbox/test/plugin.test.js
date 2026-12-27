import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { loadPlugin, renderPolling, checkPlugin, renderView, exportFiles, previewTiming, views } from '@trmnl/plugin-tools';

const root = fileURLToPath(new URL('..', import.meta.url));
const plugin = await loadPlugin(root);
// A new install: defaults for the selects and nothing in the optional text fields.
const blank = Object.fromEntries(plugin.settings.custom_fields.filter(field => field.optional).map(field => [field.keyname, '']));
const poll = async fields => {
  const request = await renderPolling(plugin, { fields: { ...blank, github_token: 'ghp_test', ...fields } });
  return { ...request, json: request.body ? JSON.parse(request.body) : null };
};
const queries = async fields => { const { n, ...rest } = (await poll(fields)).json.variables; return rest; };

test('the polling request is one authenticated GraphQL call for the default sections', async () => {
  const request = await poll({});
  assert.equal(request.verb, 'POST');
  assert.deepEqual(request.urls, ['https://api.github.com/graphql']);
  assert.deepEqual(request.headers, { authorization: 'Bearer ghp_test', 'content-type': 'application/json', 'user-agent': 'TRMNL-GitHub-Inbox' });
  assert.deepEqual(request.json.variables, {
    n: 20,
    reviews: 'is:pr is:open review-requested:@me archived:false sort:updated-desc',
    mine: 'is:pr is:open author:@me archived:false sort:updated-desc',
    assigned: 'is:open assignee:@me archived:false sort:updated-desc is:issue',
    assigned_prs: 'is:open assignee:@me archived:false sort:updated-desc is:pr',
    issues: 'is:issue is:open user:@me archived:false sort:updated-desc',
    incoming: 'is:pr is:open -author:@me user:@me archived:false sort:updated-desc',
  });
  // The order the searches are sent in: the two that follow your projects come after the personal sections.
  assert.deepEqual(Object.keys(request.json.variables), ['n', 'reviews', 'mine', 'assigned', 'assigned_prs', 'issues', 'incoming']);
  const { query } = request.json;
  assert.ok(query.startsWith('query($n:Int!,$reviews:String!,$mine:String!,$assigned:String!,$assigned_prs:String!,$issues:String!,$incoming:String!){viewer{login}'));
  for (const alias of ['reviews', 'mine', 'assigned', 'assigned_prs', 'issues', 'incoming']) assert.ok(query.includes(`${alias}:search(query:$${alias},type:ISSUE,first:$n){...list}`), alias);
  for (const alias of ['mentions', 'issues_prs', 'incoming_prs', 'custom_1', 'custom_2']) assert.ok(!query.includes(alias), alias);
  assert.equal(query.split(':search(').length - 1, 6);
  for (const field of ['reviewDecision', 'statusCheckRollup{state}', 'isDraft', 'mergeable', 'nameWithOwner', 'issueCount']) assert.ok(query.includes(field), field);
});

test('installs with neither a GitHub connection nor a token send no request', async () => {
  for (const github_token of ['', null]) assert.deepEqual((await renderPolling(plugin, { fields: { ...blank, github_token }, accessToken: '' })).urls, []);
});

test('the GitHub connection signs the request, and a token replaces it', async () => {
  const signedIn = await renderPolling(plugin, { fields: { ...blank, github_token: '' }, accessToken: 'ghu_connection' });
  assert.deepEqual(signedIn.urls, ['https://api.github.com/graphql']);
  assert.equal(signedIn.headers.authorization, 'Bearer ghu_connection');
  const both = await renderPolling(plugin, { fields: { ...blank, github_token: 'github_pat_own' }, accessToken: 'ghu_connection' });
  assert.equal(both.headers.authorization, 'Bearer github_pat_own');
  assert.equal(plugin.settings.oauth_enabled, 'true');
  assert.equal(plugin.settings.oauth_authorize_url, 'https://github.com/login/oauth/authorize');
  assert.equal(plugin.settings.oauth_token_url, 'https://github.com/login/oauth/access_token');
});

test('each section setting changes or removes its search', async () => {
  assert.equal((await queries({ reviews: 'direct' })).reviews, 'is:pr is:open user-review-requested:@me archived:false sort:updated-desc');
  assert.equal((await queries({ assigned: 'issues' })).assigned, 'is:issue is:open assignee:@me archived:false sort:updated-desc');
  assert.equal((await queries({ assigned: 'prs' })).assigned, 'is:pr is:open assignee:@me archived:false sort:updated-desc');
  assert.equal((await queries({ mine: 'attention' })).mine, 'is:pr is:open author:@me archived:false sort:updated-desc');
  assert.deepEqual(Object.keys(await queries({ reviews: 'off', mine: 'off', assigned: 'off', mentions: 'on', issues: 'on' })), ['mentions', 'mentions_prs', 'issues', 'incoming']);
  assert.deepEqual(Object.keys(await queries({ reviews: 'off', mine: 'off', assigned: 'off', mentions: 'on', issues: 'on', incoming: 'off' })), ['mentions', 'mentions_prs', 'issues']);
  // Open issues are on for a new install, and for one saved before the setting had a value.
  const issues = plugin.settings.custom_fields.find(entry => entry.keyname === 'issues');
  assert.equal(issues.default, 'on');
  assert.deepEqual(issues.options.map(option => Object.values(option)[0]).sort(), ['off', 'on']);
  for (const fields of [{}, { issues: 'on' }, { issues: '' }]) assert.equal((await queries(fields)).issues, 'is:issue is:open user:@me archived:false sort:updated-desc', JSON.stringify(fields));
  assert.deepEqual(Object.keys(await queries({ issues: 'off' })), ['reviews', 'mine', 'assigned', 'assigned_prs', 'incoming']);
  const { issues: unused, ...withoutIssues } = await queries({});
  assert.deepEqual(await queries({ issues: 'off' }), withoutIssues);
  const mentions = await queries({ mentions: 'on' });
  assert.equal(mentions.mentions, 'is:open mentions:@me archived:false sort:updated-desc is:issue');
  assert.equal(mentions.mentions_prs, 'is:open mentions:@me archived:false sort:updated-desc is:pr');
  const none = await poll({ reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off' });
  assert.deepEqual(none.json.variables, { n: 20 });
  assert.ok(none.json.query.startsWith('query($n:Int!){viewer{login} rateLimit{remaining resetAt}}'));
});

test('incoming pull requests are other people\'s in your repositories, or in the listed ones, and can be switched off', async () => {
  const field = plugin.settings.custom_fields.find(entry => entry.keyname === 'incoming');
  assert.equal(field.field_type, 'select');
  assert.equal(field.name, 'Incoming pull requests');
  assert.equal(field.default, 'on');
  assert.deepEqual(field.options.map(option => Object.values(option)[0]).sort(), ['off', 'on']);
  // On for a new install, and for an install saved before the setting existed.
  // Pull requests you wrote stay out: they have their own section.
  const own = 'is:pr is:open -author:@me user:@me archived:false sort:updated-desc';
  assert.equal((await queries({})).incoming, own);
  assert.equal((await queries({ incoming: 'on' })).incoming, own);
  assert.equal((await queries({ incoming: '' })).incoming, own);
  // It names pull requests, so it is one search, sent after the open issues and before the custom searches.
  const all = await queries({ mentions: 'on', issues: 'on', custom_1_query: 'is:issue label:bug', custom_2_query: 'is:pr label:bug' });
  assert.deepEqual(Object.keys(all), ['reviews', 'mine', 'assigned', 'assigned_prs', 'mentions', 'mentions_prs', 'issues', 'incoming', 'custom_1', 'custom_2']);
  const request = await poll({ mentions: 'on', issues: 'on', custom_1_query: 'is:issue label:bug' });
  assert.ok(request.json.query.includes(' issues:search(query:$issues,type:ISSUE,first:$n){...list} incoming:search(query:$incoming,type:ISSUE,first:$n){...list} custom_1:search('));
  assert.ok(request.json.query.includes(',$issues:String!,$incoming:String!,$custom_1:String!)'));
  // Listed repositories replace "yours" as the scope; pull requests you wrote stay out either way.
  assert.equal((await queries({ repositories: 'octocat/hello-world, my-org, -my-org/archive' })).incoming, 'is:pr is:open -author:@me repo:octocat/hello-world user:my-org -repo:my-org/archive archived:false sort:updated-desc');
  // Hidden drafts, extra filters and the order shape it as they do the other pull request searches.
  assert.equal((await queries({ drafts: 'hide', filters: ' -label:"on hold" ', sort: 'created-asc' })).incoming, 'is:pr is:open -author:@me draft:false user:@me archived:false -label:"on hold" sort:created-asc');
  assert.equal((await queries({ repositories: 'my-org', drafts: 'hide', filters: '-label:x', sort: 'comments-desc' })).incoming, 'is:pr is:open -author:@me draft:false user:my-org archived:false -label:x sort:comments-desc');
  // Off sends no search for it and leaves the others alone.
  const off = await poll({ incoming: 'off' });
  assert.deepEqual(Object.keys(off.json.variables), ['n', 'reviews', 'mine', 'assigned', 'assigned_prs', 'issues']);
  assert.ok(!off.json.query.includes('incoming'));
  const { incoming, ...others } = await queries({});
  assert.deepEqual(await queries({ incoming: 'off' }), others);
});

test('what matters most and recent activity are offered with assigned first and a day as the defaults', async () => {
  const field = name => plugin.settings.custom_fields.find(entry => entry.keyname === name);
  const values = name => field(name).options.map(option => String(Object.values(option)[0]));
  assert.equal(field('priority').name, 'What matters most');
  assert.equal(field('priority').default, 'assigned');
  assert.deepEqual(values('priority'), ['assigned', 'reviews', 'mine']);
  assert.equal(field('highlight').name, 'Mark recent activity');
  assert.equal(String(field('highlight').default), '24');
  assert.deepEqual(values('highlight').sort(), ['1', '24', '4', 'off']);
  // Neither changes what is asked of GitHub: the transform orders and marks what comes back.
  for (const fields of [{ priority: 'reviews' }, { priority: 'mine' }, { highlight: 'off' }, { highlight: '1' }]) assert.deepEqual((await poll(fields)).json, (await poll({})).json, JSON.stringify(fields));
});

test('repositories, extra filters, drafts and order shape every built-in search', async () => {
  const scoped = await queries({ repositories: 'octocat/hello-world,  https://github.com/my-org , -my-org/archive, @solo/*, !noisy, team/', issues: 'on' });
  const scope = 'repo:octocat/hello-world user:my-org -repo:my-org/archive user:solo -user:noisy user:team';
  assert.equal(scoped.reviews, `is:pr is:open review-requested:@me ${scope} archived:false sort:updated-desc`);
  assert.equal(scoped.issues, `is:issue is:open ${scope} archived:false sort:updated-desc`);
  assert.equal(scoped.incoming, `is:pr is:open -author:@me ${scope} archived:false sort:updated-desc`);
  const tuned = await queries({ filters: ' -author:app/dependabot -label:"on hold" ', drafts: 'hide', sort: 'created-asc' });
  assert.equal(tuned.mine, 'is:pr is:open author:@me draft:false archived:false -author:app/dependabot -label:"on hold" sort:created-asc');
  assert.equal(tuned.incoming, 'is:pr is:open -author:@me draft:false user:@me archived:false -author:app/dependabot -label:"on hold" sort:created-asc');
  // Issues have no drafts to leave out.
  assert.equal(tuned.issues, 'is:issue is:open user:@me archived:false -author:app/dependabot -label:"on hold" sort:created-asc');
  // Draft pull requests are filtered by the transform in a section that mixes in issues.
  assert.equal(tuned.assigned, 'is:open assignee:@me archived:false -author:app/dependabot -label:"on hold" sort:created-asc is:issue');
  assert.equal(tuned.assigned_prs, 'is:open assignee:@me archived:false -author:app/dependabot -label:"on hold" sort:created-asc is:pr');
  // Quotes and backslashes typed into the repository list cannot break out of the query.
  assert.equal((await queries({ repositories: 'a/b" OR \\' })).reviews, 'is:pr is:open review-requested:@me repo:a/b user:or archived:false sort:updated-desc');
});

test('custom searches run as written, with quotes and backslashes surviving the JSON body', async () => {
  const custom = await queries({ reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off', repositories: 'my-org', projects: 'my-org/website', filters: '-label:x',
    custom_1_query: ' is:issue is:open label:"good first issue" in:title "C:\\temp" ', custom_2_query: 'is:pr author:app/dependabot sort:created-asc' });
  assert.deepEqual(custom, { custom_1: 'is:issue is:open label:"good first issue" in:title "C:\\temp" sort:updated-desc', custom_2: 'is:pr author:app/dependabot sort:created-asc' });
});

test('settings keep the token out of the repository and describe every field', () => {
  const { settings } = plugin;
  assert.equal(settings.strategy, 'polling');
  assert.equal(settings.polling_verb, 'post');
  const text = YAML.stringify(settings);
  assert.ok(!/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/.test(text));
  const token = settings.custom_fields.find(field => field.keyname === 'github_token');
  assert.equal(token.field_type, 'password');
  assert.equal(token.default, undefined);
  assert.equal(token.optional, true);
  const names = settings.custom_fields.map(field => field.keyname);
  assert.equal(new Set(names).size, names.length);
  for (const field of settings.custom_fields.filter(field => field.field_type === 'select' && !field.multiple)) {
    const values = field.options.map(option => String(Object.values(option)[0]));
    assert.ok(values.includes(String(field.default)), field.keyname);
    assert.ok(values.every(value => value === value.toLowerCase()), field.keyname);
  }
  assert.ok(settings.description.length <= 35);
});

test('committed fixtures match the generator', async () => {
  const before = Object.fromEntries(await Promise.all(Object.values(plugin.config.fixtures).map(async entry => [entry.file, await readFile(new URL(`../${entry.file}`, import.meta.url), 'utf8')])));
  await promisify(execFile)(process.execPath, ['scripts/generate-fixtures.js'], { cwd: root });
  for (const [file, contents] of Object.entries(before)) assert.equal(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), contents, file);
});

// Emoji and the marks that join or style them: e-ink fonts cannot draw them.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/u;
// The page without the shared script and the drawn images, so only markup and text are left.
// The arrangements the fitting script chooses from travel as JSON in one attribute; it is checked on its own.
const markup = html => html.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+/g, 'data:').replace(/\sdata-fit="[^"]*"/g, '');
const count = (html, text) => html.split(text).length - 1;

test('every fixture renders all four views with framework markup only', async () => {
  await checkPlugin(plugin);
  // Every recorded response under every arrangement the review board covers, plus dark and the grouping choices.
  const arrangements = [...new Set([{}, { appearance: 'dark' }, { layout: 'list' }, { layout: 'counts' }, { group_by: 'repository' }, { priority: 'reviews' }, { priority: 'mine', highlight: 'off' }, ...plugin.config.review.cases.map(entry => entry.fields ?? {})].map(fields => JSON.stringify(fields)))].map(fields => JSON.parse(fields));
  for (const [name, data] of Object.entries(plugin.fixtures)) {
    for (const fields of arrangements) {
      for (const view of views) {
        const where = `${name} ${view} ${JSON.stringify(fields)}`;
        const html = await renderView(plugin, view, { data, fields, ...previewTiming(plugin, name) });
        assert.match(html, /class="layout /, where);
        assert.match(html, /class="title_bar/, where);
        assert.ok(!/<style\b|\sstyle\s*=/.test(html), where);
        assert.ok(!EMOJI.test(html), where);
        const body = markup(html);
        // Nothing unrendered, no leaked values, and images are the drawn glyphs only.
        assert.ok(!/\{\{|\{%|%\}|\}\}|undefined|\[object Object\]|\bNaN\b/.test(body), where);
        assert.ok([...body.matchAll(/<img\b[^>]*>/g)].every(([tag]) => /\ssrc="data:"/.test(tag) && /\salt="[^"]*"/.test(tag)), where);
        assert.ok(!/\s(?:width|height|color|bgcolor|align)\s*=|<(?:font|center|link|iframe)\b/i.test(body), where);
        // The transform's class lists arrive whole: no empty or dangling responsive prefix.
        for (const [, classes] of body.matchAll(/\sclass="([^"]*)"/g)) assert.ok(classes.split(/\s+/).filter(Boolean).every(name => /^(?:(?:sm|md|lg|portrait|landscape):)*[a-z][a-z0-9_]*(?:-{1,2}[a-z0-9.]+)*$/.test(name)), `${where}: ${classes}`);
        // A list screen draws exactly one of: the lead, the board, or both; messages and counts draw neither.
        const lead = count(body, 'data-lead="true"');
        const board = count(body, 'data-board="true"');
        assert.ok(lead <= 1 && board <= 1, where);
        if (/data-count=/.test(body)) assert.equal(lead + board, 0, where);
      }
    }
  }
  const render = (view, fixture, fields = {}) => renderView(plugin, view, { data: plugin.fixtures[fixture], fields, ...previewTiming(plugin, fixture) });
  const rows = html => count(html, 'data-row="true"');
  // Full: the lead, then the board under its headings. Section counts sit on the headings now.
  const full = await render('full', 'inbox');
  // By default the most recently updated assigned item leads.
  for (const text of ['data-lead="true"', '>ASSIGNED</span>', 'northwind/harbor-api #1198', 'Bookings made at midnight UTC land on the wrong day', 'Opened by ines-r · 9 comments · bug · priority', '>3h ago</span>', '>UPDATED</span>',
    'ASSIGNED TO YOU · 3', 'YOUR PULL REQUESTS · 4', 'REVIEW REQUESTS · 3', 'OPEN ISSUES · 2', 'INCOMING PULL REQUESTS · 2', 'Paginate the availability endpoint', 'Export loses the tags on archived notes', 'Write the import guide', 'Sort the tag list alphabetically',
    '>harbor-api</span>', '>1h</span>', 'alt="CHANGES"', 'alt="APPROVED"', 'alt="ISSUE"', 'alt="REVIEW"', '>REVIEW</span>',
    // Thirteen rows under five headings are more than either landscape screen holds in one column.
    'grid--cols-2 portrait:grid--cols-1 lg:grid--cols-2 lg:portrait:grid--cols-1', 'marlowe · Updated 16:00']) assert.ok(full.includes(text), text);
  assert.equal(count(full, 'data-lead="true"'), 1);
  assert.equal(count(full, 'data-group-header="true"'), 5);
  assert.equal(rows(full), 13);
  // A request for your review is drawn as one even though its checks are failing: all three requests are, and nothing else is.
  assert.equal(count(full, 'alt="REVIEW"'), 3);
  assert.equal(count(full, 'alt="FAILING"'), 0);
  // The sections are drawn in the order of what matters most, open issues and incoming pull requests after them.
  const order = (html, texts) => texts.map(text => html.indexOf(text));
  const drawn = order(full, ['ASSIGNED TO YOU · 3', 'YOUR PULL REQUESTS · 4', 'REVIEW REQUESTS · 3', 'OPEN ISSUES · 2', 'INCOMING PULL REQUESTS · 2']);
  assert.ok(drawn.every((at, index) => at > 0 && (index === 0 || at > drawn[index - 1])), String(drawn));
  // The lead is not repeated on the board, and the reverse panel says it is waiting on the reader.
  assert.equal(count(full, 'Bookings made at midnight UTC land on the wrong day'), 1);
  assert.equal(count(full, 'Return 409 when a booking overlaps an existing hold'), 1);
  // Review requests first: the most recently updated request from a person leads, and the sections change places.
  const reviewsFirst = await render('full', 'inbox', { priority: 'reviews' });
  for (const text of ['>REVIEW</span>', 'northwind/atlas #482', 'priya-n is waiting for your review · 3 comments · performance', 'Bookings made at midnight UTC land on the wrong day', 'Return 409 when a booking overlaps an existing hold']) assert.ok(reviewsFirst.includes(text), text);
  assert.equal(count(reviewsFirst, 'Cache tile lookups behind a read-through layer'), 1);
  // The lead's glyph is not drawn; the two requests left on the board are.
  assert.deepEqual([count(reviewsFirst, 'alt="REVIEW"'), count(reviewsFirst, 'alt="FAILING"')], [2, 0]);
  const swapped = order(reviewsFirst, ['REVIEW REQUESTS · 3', 'YOUR PULL REQUESTS · 4', 'ASSIGNED TO YOU · 3', 'OPEN ISSUES · 2', 'INCOMING PULL REQUESTS · 2']);
  assert.ok(swapped.every((at, index) => at > 0 && (index === 0 || at > swapped[index - 1])), String(swapped));
  assert.equal(rows(reviewsFirst), 13);
  const yoursFirst = await render('full', 'inbox', { priority: 'mine' });
  for (const text of ['>MAKE CHANGES</span>', 'northwind/harbor-api #1209', 'A reviewer asked for changes on your pull request · 6 comments']) assert.ok(yoursFirst.includes(text), text);
  const moved = order(yoursFirst, ['YOUR PULL REQUESTS · 4', 'ASSIGNED TO YOU · 3', 'REVIEW REQUESTS · 3', 'OPEN ISSUES · 2', 'INCOMING PULL REQUESTS · 2']);
  assert.ok(moved.every((at, index) => at > 0 && (index === 0 || at > moved[index - 1])), String(moved));
  assert.match(full, /rounded inverse bg--canvas [^"]*" data-lead="true"/);
  assert.ok(!full.includes('data-count='));
  // Counts only: figures, no lead and no board.
  const counts = await render('full', 'inbox', { layout: 'counts' });
  assert.ok(!counts.includes('Paginate the availability endpoint') && !counts.includes('data-lead=') && !counts.includes('data-board='));
  assert.equal(count(counts, 'data-count='), 5);
  for (const text of ['data-count="reviews"', 'data-count="issues"', 'data-count="incoming"', 'Review requests', 'Your pull requests', 'Assigned to you', 'Open issues', 'Incoming pull requests']) assert.ok(counts.includes(text), text);
  assert.deepEqual([...counts.matchAll(/data-count="([a-z_0-9]+)"/g)].map(([, key]) => key), ['assigned', 'mine', 'reviews', 'issues', 'incoming']);
  assert.deepEqual([...(await render('full', 'inbox', { layout: 'counts', priority: 'reviews' })).matchAll(/data-count="([a-z_0-9]+)"/g)].map(([, key]) => key), ['reviews', 'mine', 'assigned', 'issues', 'incoming']);
  // List only: no lead, so its item is a row again.
  const list = await render('full', 'inbox', { layout: 'list' });
  assert.ok(!list.includes('data-count=') && !list.includes('data-lead='));
  assert.ok(list.includes('ASSIGNED TO YOU · 3') && list.includes('Bookings made at midnight UTC land on the wrong day') && list.includes('REVIEW REQUESTS · 3') && list.includes('OPEN ISSUES · 2'));
  assert.deepEqual([count(list, 'alt="REVIEW"'), count(list, 'alt="FAILING"')], [3, 0]);
  assert.equal(rows(list), 14);
  // Elsewhere a pull request's trouble is drawn: the busy inbox has failing checks outside its review requests.
  assert.ok((await render('full', 'busy', { layout: 'list' })).includes('alt="FAILING"'));
  // The small views draw the queue; the quadrant adds one line of totals.
  const quadrant = await render('quadrant', 'inbox');
  for (const text of ['data-lead="true"', '>ASSIGNED</span>', 'harbor-api #1198', '>Bookings made at midnight UTC land on the...</span>', '>Opened by ines-r · 9 comments · bug · priority</span>', '10 more need you · Assigned 3 · Your PRs 4 · Reviews 3 · Issues 2 · Incoming 2', 'alt="ASSIGNED"', 'alt="INCOMING"', 'alt="ISSUE"',
    'Cache tile lookups behind a read-through layer']) assert.ok(quadrant.includes(text), text);
  assert.ok(!quadrant.includes('Bookings made at midnight UTC land on the wrong day'));
  assert.ok(!quadrant.includes('data-group-header='));
  assert.equal(rows(quadrant), 13);
  // The queue is in priority order: what is assigned, your stuck and approved pull requests, people's review requests, a person's incoming
  // pull request and new issue, the bots', then what is not waiting on the reader, the issue they opened themselves last.
  const queued = order(quadrant, ['Search ignores words with apostrophes', 'Document the tile cache settings', 'Paginate the availability endpoint', 'Export a week of notes as one Markdown file', 'Cache tile lookups behind a read-through layer',
    'Return 409 when a booking overlaps an existing hold', 'Sort the tag list alphabetically', 'Export loses the tags on archived notes', 'Bump the map renderer to 4.2', 'Bump the Markdown parser to 3.1', 'Replace the hand-rolled debounce in the search box',
    'Add the high-contrast palette', 'Write the import guide']);
  assert.ok(queued.every((at, index) => at > 0 && (index === 0 || at > queued[index - 1])), String(queued));
  assert.ok((await render('quadrant', 'inbox', { priority: 'reviews' })).includes('10 more need you · Reviews 3 · Your PRs 4 · Assigned 3 · Issues 2 · Incoming 2'));
  // One page of a longer section makes the figure a lower bound.
  assert.ok((await render('quadrant', 'busy')).includes('88+ more need you · Assigned 12 · Your PRs 27 · Reviews 14 · Mentions 143 · Issues 1.2K · Incoming 16 · Custom 8 · Custom 2 6'));
  const byRepository = await render('full', 'busy', { group_by: 'repository' });
  // So are the repository figures, which are counted from the rows that came back.
  const figures = [...markup(byRepository).matchAll(/>([A-Z][A-Z0-9-]*) · (\d+\+?)</g)].map(([, repo, figure]) => [repo, figure]);
  assert.deepEqual(figures, [['DESIGN-TOKENS', '18+'], ['HARBOR-API', '19+'], ['TILEKIT', '18+'], ['INTERNAL-DEVELOPER-PLATFORM-DOCS', '19+'], ['ATLAS', '19+'], ['FIELDNOTES', '17+']]);
  // Every one of the 110 rows that came back is counted once.
  assert.equal(figures.reduce((sum, [, figure]) => sum + parseInt(figure, 10), 0), 110);
  const strip = await render('half_horizontal', 'inbox');
  assert.ok(strip.includes('data-lead="true"') && strip.includes('grid grid--cols-2 portrait:grid--cols-1 gap w--full') && !strip.includes('data-group-header='));
  // The strip's lead is half as wide in landscape, so it carries the headline twice: short for landscape, whole for portrait.
  assert.ok(strip.includes('<div class="flex w--full portrait:hidden"><span class="title lg:title--large w--full" data-small="title title--small w--full" data-clamp="2">Bookings made at midnight UTC land on the...</span></div>'));
  assert.ok(strip.includes('<div class="hidden portrait:flex w--full"><span class="title lg:title--large w--full" data-small="title title--small w--full" data-clamp="2">Bookings made at midnight UTC land on the wrong day</span></div>'));
  assert.equal(rows(strip), 13);
  assert.equal(rows(await render('half_horizontal', 'inbox', { layout: 'list' })), 14);
  // The narrow column keeps the headings and moves the repository under each title.
  const column = await render('half_vertical', 'inbox');
  assert.equal(count(column, 'data-group-header="true"'), 5);
  assert.ok(column.includes('data-lead="true"') && column.includes('>harbor-api</span>'));
  // Its headline is the middle cut: this one fits whole, the busy fixture's does not.
  assert.ok(column.includes('>Bookings made at midnight UTC land on the wrong day</span>'));
  const headline = async (view, fields = {}) => /data-lead="true"[\s\S]*?<span class="title[^"]*"(?: data-small="[^"]*")? data-clamp="\d">([^<]*)<\/span>/.exec(await render(view, 'busy', fields))[1];
  // The busy inbox leads with the assigned issue updated an hour ago: 'Handle a timezone change while the booking form is open without losing what the customer typed'.
  assert.equal(await headline('half_vertical'), 'Handle a timezone change while the booking form is...');
  assert.equal(await headline('quadrant'), 'Handle a timezone change while the...');
  assert.equal(await headline('half_horizontal'), 'Handle a timezone change while the...');
  assert.ok((await render('full', 'busy')).includes('>Handle a timezone change while the booking form is open without losing what...</span>'));
  for (const view of views) assert.ok((await render(view, 'busy')).includes('>Opened by devon-w · good first issue · help wanted</span>'), view);
  // With review requests first it leads with the request updated an hour ago.
  const reviewing = { priority: 'reviews' };
  assert.equal(await headline('half_vertical', reviewing), 'Speed up cold starts by loading the route table...');
  assert.equal(await headline('quadrant', reviewing), 'Speed up cold starts by loading the route...');
  assert.equal(await headline('half_horizontal', reviewing), 'Speed up cold starts by loading the route...');
  assert.ok((await render('full', 'busy', reviewing)).includes('>Speed up cold starts by loading the route table lazily instead of at import...</span>'));
  for (const view of views) assert.ok((await render(view, 'busy', reviewing)).includes('>tobias-k is waiting for your review · Changes requested · backend · needs-triage</span>'), view);
  // The narrow views drop the account and time from the title bar in portrait; the wide ones keep them.
  for (const view of views) assert.equal((await render(view, 'inbox')).includes('<span class="instance portrait:hidden">marlowe · Updated 16:00</span>'), ['half_vertical', 'quadrant'].includes(view), view);
  for (const view of ['full', 'half_horizontal']) assert.ok((await render(view, 'inbox')).includes('<span class="instance">marlowe · Updated 16:00</span>'), view);
  // When GitHub refused a section the title bar says so in place of the account, and an empty inbox is not called clear.
  const refused = [{ type: 'FORBIDDEN', path: ['mine'], message: 'Resource not accessible by personal access token' }];
  for (const view of views) {
    for (const name of ['inbox', 'quiet', 'clear']) {
      const failed = markup(await renderView(plugin, view, { data: { ...plugin.fixtures[name], errors: refused }, ...previewTiming(plugin, name) }));
      const bar = failed.split('class="title_bar')[1];
      assert.ok(bar.includes('>Some sections failed · Updated 16:00</span>') && !bar.includes('marlowe'), `${view} ${name}`);
      assert.ok(!failed.includes('All clear'), `${view} ${name}`);
      assert.equal(failed.includes('data-lead="true"'), name !== 'clear', `${view} ${name}`);
    }
    // Nothing found and a section missing: the figures are shown, each a nought, rather than a blank view.
    const empty = markup(await renderView(plugin, view, { data: { ...plugin.fixtures.clear, errors: refused }, ...previewTiming(plugin, 'clear') }));
    assert.equal(count(empty, 'data-count='), 5, view);
    assert.notEqual(empty.split('<div class="title_bar')[0].replace(/<[^>]*>/g, '').trim(), '', view);
    const bar = markup(await render(view, 'clear')).split('class="title_bar')[1];
    assert.ok(bar.includes('marlowe · Updated 16:00') && !bar.includes('Some sections failed'), view);
  }
  // A row a screen has no room for is hidden there by the framework's display classes.
  assert.ok(column.includes('class=" hidden portrait:flex lg:hidden lg:portrait:flex" data-row="true"'));
  // Details reach the rows: a second line in the full view, and the age only when asked for.
  const detailed = await render('full', 'inbox', { layout: 'list', details: 'repo,owner,number,author,comments,labels' });
  for (const text of ['>northwind/harbor-api #1209</span>', '>marlowe · 6 comments</span>', '>ines-r · 9 comments · bug · priority</span>']) assert.ok(detailed.includes(text), text);
  assert.ok(!detailed.includes('>1h</span>'));
  // One item: the lead fills the view and no board is drawn.
  for (const view of views) {
    const solo = await render(view, 'quiet');
    assert.ok(solo.includes('data-lead="true"') && !solo.includes('data-board=') && rows(solo) === 0, view);
    // Alone, only the quadrant is too small for the whole headline.
    const short = view === 'quadrant';
    assert.equal(solo.includes('>Cache tile lookups behind a read-through...</span>'), short, view);
    assert.equal(solo.includes('>Cache tile lookups behind a read-through layer</span>'), !short, view);
    assert.ok(solo.includes('>priya-n is waiting for your review · 3 comments · performance</span>'), view);
  }
  assert.ok((await render('full', 'quiet')).includes('Nothing else is waiting'));
  assert.ok((await render('quadrant', 'quiet')).includes('Nothing else is waiting · Assigned 0 · Your PRs 0 · Reviews 1 · Issues 0 · Incoming 0'));
  // An item that is not waiting on the reader leads in outline rather than reverse.
  const calm = structuredClone(plugin.fixtures.quiet);
  calm.data.mine = calm.data.reviews;
  calm.data.reviews = { issueCount: 0, nodes: [] };
  const outlined = await renderView(plugin, 'full', { data: calm, ...previewTiming(plugin, 'quiet') });
  assert.match(outlined, /rounded outline [^"]*" data-lead="true"/);
  assert.ok(outlined.includes('>IN REVIEW</span>') && outlined.includes('label--outline'));
  assert.ok((await render('quadrant', 'auth')).includes('connect GitHub again, or replace the token.'));
  assert.ok((await render('half_horizontal', 'no-token')).includes('Connect GitHub'));
  for (const view of views) {
    const clear = await render(view, 'clear');
    assert.ok(clear.includes('All clear') && !clear.includes('data-lead=') && !clear.includes('data-board='), view);
  }
  assert.ok((await render('half_vertical', 'inbox', { appearance: 'dark' })).includes('inverse bg--canvas'));
  assert.ok((await render('half_vertical', 'inbox', { appearance: 'dark' })).includes('data-appearance="dark"'));
  // A dark half or quadrant is already reversed, so its lead is outlined; a dark full view keeps the reverse panel.
  for (const view of views) {
    const dark = await render(view, 'inbox', { appearance: 'dark' });
    assert.match(dark, view === 'full' ? /rounded inverse bg--canvas [^"]*" data-lead="true"/ : /rounded outline [^"]*" data-lead="true"/, view);
    assert.match(await render(view, 'inbox'), /rounded inverse bg--canvas [^"]*" data-lead="true"/, view);
  }
  // Text from GitHub is escaped wherever it lands: the lead, its notes, the board and the queue.
  const hostile = structuredClone(plugin.fixtures.inbox);
  for (const section of ['reviews', 'mine', 'assigned', 'issues', 'incoming']) {
    for (const node of hostile.data[section].nodes) Object.assign(node, { title: `<img src=x onerror=alert(${node.number})> & co`, author: { login: '<b>eve</b>' }, labels: { nodes: [{ name: '"><i>tag</i>' }] }, repository: { nameWithOwner: 'acme/<u>app</u>' } });
  }
  for (const view of views) {
    for (const fields of [{}, { layout: 'list', details: 'repo,owner,number,author,labels' }, { layout: 'counts' }]) {
      const escaped = markup(await renderView(plugin, view, { data: hostile, fields, ...previewTiming(plugin, 'inbox') }));
      assert.ok(!/<img src=x|<b>|<i>|<u>/.test(escaped), `${view} ${JSON.stringify(fields)}`);
      if (fields.layout !== 'counts') assert.ok(escaped.includes('&lt;img src=x onerror=alert(1217)&gt; &amp; co'), `${view} ${JSON.stringify(fields)}`);
    }
  }
  const lead = markup(await renderView(plugin, 'full', { data: hostile, ...previewTiming(plugin, 'inbox') }));
  // The most recently updated assigned item still leads.
  for (const text of ['acme/&lt;u&gt;app&lt;/u&gt; #1198', '&lt;img src=x onerror=alert(1198)&gt; &amp; co', '>Opened by &lt;b&gt;eve&lt;/b&gt;']) assert.ok(lead.includes(text), text);
  assert.match(lead, />Opened by &lt;b&gt;eve&lt;\/b&gt; · 9 comments · (?:&quot;|&#34;)&gt;&lt;i&gt;tag&lt;\/i&gt;</);
  // Review requests first: every author is a person now, and the most recently updated request leads.
  const asked = markup(await renderView(plugin, 'full', { data: hostile, fields: { priority: 'reviews' }, ...previewTiming(plugin, 'inbox') }));
  for (const text of ['acme/&lt;u&gt;app&lt;/u&gt; #482', '&lt;img src=x onerror=alert(482)&gt; &amp; co', '&lt;b&gt;eve&lt;/b&gt; is waiting for your review']) assert.ok(asked.includes(text), text);
  assert.match(asked, /is waiting for your review · 3 comments · (?:&quot;|&#34;)&gt;&lt;i&gt;tag&lt;\/i&gt;</);
  // An incoming pull request leads when nothing else is there, and its author is escaped too.
  const arriving = { data: { viewer: hostile.data.viewer, incoming: hostile.data.incoming } };
  const arrived = markup(await renderView(plugin, 'full', { data: arriving, ...previewTiming(plugin, 'inbox') }));
  for (const text of ['>NEW PR</span>', 'acme/&lt;u&gt;app&lt;/u&gt; #61', '>&lt;b&gt;eve&lt;/b&gt; opened a pull request · 1 comment · ']) assert.ok(arrived.includes(text), text);
  // So does a new issue, and its author is escaped as well.
  const reported = markup(await renderView(plugin, 'full', { data: { data: { viewer: hostile.data.viewer, issues: hostile.data.issues } }, ...previewTiming(plugin, 'inbox') }));
  for (const text of ['>NEW ISSUE</span>', 'acme/&lt;u&gt;app&lt;/u&gt; #62', '>Opened by &lt;b&gt;eve&lt;/b&gt; · 1 comment · ']) assert.ok(reported.includes(text), text);
});

test('a section with a count but no rows to list never leaves a view blank', async () => {
  const draft = { ...structuredClone(plugin.fixtures.quiet.data.reviews.nodes[0]), isDraft: true };
  // Twenty-five assigned, and every one on the page that was fetched is a draft the installer hides.
  const data = { data: { viewer: { login: 'marlowe' }, assigned: { issueCount: 25, nodes: [draft] } } };
  for (const fields of [{ drafts: 'hide' }, { drafts: 'hide', layout: 'list' }]) {
    for (const view of views) {
      const html = markup(await renderView(plugin, view, { data, fields, ...previewTiming(plugin, 'quiet') }));
      const text = html.split('<div class="title_bar')[0].replace(/<[^>]*>/g, '').trim();
      assert.notEqual(text, '', `${view} ${JSON.stringify(fields)} draws nothing above the title bar`);
      // With nothing to list the view shows the section's figure instead.
      assert.ok(html.includes('data-count="assigned"') && />24<\/span>/.test(html) && !html.includes('data-board=') && !html.includes('data-lead='), `${view} ${JSON.stringify(fields)}`);
    }
  }
});

test('the import ZIP carries polling settings, not static data', () => {
  const files = exportFiles(plugin);
  assert.deepEqual(Object.keys(files).sort(), ['settings.yml', 'transform.js', ...views.map(view => `${view}.liquid`)].sort());
  const settings = YAML.parse(files['settings.yml']);
  assert.ok(!settings.static_data, 'polling recipes carry no static data');
  assert.equal(settings.polling_url, plugin.settings.polling_url);
  assert.equal(settings.polling_body, plugin.settings.polling_body);
  assert.equal(files['transform.js'], plugin.transform);
});

test('a custom search that names neither issues nor pull requests is sent as two', async () => {
  const split = await queries({ reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off', custom_1_query: 'is:open is:private label:bug', custom_2_query: 'is:open type:pr label:bug' });
  assert.deepEqual(split, { custom_1: 'is:open is:private label:bug sort:updated-desc is:issue', custom_1_prs: 'is:open is:private label:bug sort:updated-desc is:pr', custom_2: 'is:open type:pr label:bug sort:updated-desc' });
});

test('every board carries arrangements the fitting script can read, built from framework classes', async () => {
  const unescape = text => text.replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  for (const [name, data] of Object.entries(plugin.fixtures)) {
    for (const fields of [{}, { layout: 'list' }, { group_by: 'repository' }, { details: 'none' }]) {
      for (const view of views) {
        const where = `${name} ${view} ${JSON.stringify(fields)}`;
        const html = await renderView(plugin, view, { data, fields, ...previewTiming(plugin, name) });
        const boards = [...html.matchAll(/data-board="true" data-fit="([^"]*)"/g)];
        assert.equal(boards.length, count(html, 'data-board="true"'), where);
        for (const [, text] of boards) {
          const plan = JSON.parse(unescape(text));
          assert.ok(plan.steps.length >= 2, where);
          // The last one-column arrangement without state words is the fallback for the narrowest screen.
          assert.ok(plan.steps.some(step => step.c.grid === 'grid--cols-1' && step.c.word === 'hidden'), where);
          for (const classes of [plan.now, ...plan.steps.map(step => step.c)]) {
            assert.deepEqual(Object.keys(classes).sort(), ['chip', 'glyph', 'grid', 'inner', 'side', 'title', 'where', 'word'], where);
            for (const value of Object.values(classes)) assert.ok(value.split(' ').filter(Boolean).every(token => /^(?:(?:lg|portrait):)*[a-z][a-z0-9_]*(?:-{1,2}[a-z0-9.]+)*$/.test(token)), `${where} ${value}`);
          }
          // Every role the arrangements name is marked in the rows.
          const roles = new Set([...html.matchAll(/data-k="([^"{]*)"/g)].flatMap(([, value]) => value.split(' ')));
          for (const role of ['chip', 'grid', 'side', 'title', 'word']) assert.ok(roles.has(role), `${where} ${role}`);
        }
        // Rows beyond what the two TRMNL models hold are in the markup, hidden, for larger screens.
        if (boards.length) assert.ok(count(html, 'data-row="true"') >= 1, where);
      }
    }
  }
});

test('projects to watch scope the open issues and incoming pull requests, and nothing else', async () => {
  const field = plugin.settings.custom_fields.find(entry => entry.keyname === 'projects');
  assert.deepEqual([field.field_type, field.name, field.optional, field.default], ['string', 'Projects to watch', true, undefined]);
  const names = plugin.settings.custom_fields.map(entry => entry.keyname);
  assert.equal(names.indexOf('projects'), names.indexOf('repositories') + 1);
  const personal = { reviews: 'is:pr is:open review-requested:@me', mine: 'is:pr is:open author:@me', assigned: 'is:open assignee:@me' };
  const tail = ' archived:false sort:updated-desc';
  const built = (scope, watch) => ({ reviews: `${personal.reviews}${scope}${tail}`, mine: `${personal.mine}${scope}${tail}`, assigned: `${personal.assigned}${scope}${tail} is:issue`, assigned_prs: `${personal.assigned}${scope}${tail} is:pr`,
    mentions: `is:open mentions:@me${scope}${tail} is:issue`, mentions_prs: `is:open mentions:@me${scope}${tail} is:pr`, issues: `is:issue is:open${watch}${tail}`, incoming: `is:pr is:open -author:@me${watch}${tail}` });
  const sent = fields => queries({ mentions: 'on', ...fields });
  // Neither list: the personal sections look everywhere, the two that follow a project look at your own repositories.
  assert.deepEqual(await sent({}), built('', ' user:@me'));
  // Projects alone: they are the scope of those two, and the personal sections still look everywhere.
  assert.deepEqual(await sent({ projects: 'my-org/website, my-org/api' }), built('', ' repo:my-org/website repo:my-org/api'));
  assert.deepEqual(await sent({ projects: 'my-org' }), built('', ' user:my-org'));
  // Repositories alone: one scope for everything, as before.
  assert.deepEqual(await sent({ repositories: 'work-org, octocat/hello-world' }), built(' user:work-org repo:octocat/hello-world', ' user:work-org repo:octocat/hello-world'));
  // Both: each list scopes its own sections, and neither leaks into the other's.
  assert.deepEqual(await sent({ repositories: 'work-org', projects: 'my-org/website, side-org, -side-org/attic' }), built(' user:work-org', ' repo:my-org/website user:side-org -repo:side-org/attic'));
  // A projects list that only leaves things out means "mine, except these", whatever the repositories say.
  assert.deepEqual(await sent({ projects: '-my-org/archive, !noisy' }), built('', ' user:@me -repo:my-org/archive -user:noisy'));
  assert.deepEqual(await sent({ repositories: 'work-org', projects: '-my-org/archive, !noisy' }), built(' user:work-org', ' user:@me -repo:my-org/archive -user:noisy'));
  // Empty projects fall back to the repositories, and those to "mine" when they only leave things out.
  assert.deepEqual(await sent({ repositories: '-my-org/archive', projects: '' }), built(' -repo:my-org/archive', ' user:@me -repo:my-org/archive'));
  for (const projects of ['   ', ',', ' , / , "']) assert.deepEqual(await sent({ repositories: 'work-org', projects }), built(' user:work-org', ' user:work-org'), JSON.stringify(projects));
  // @me is you in either list, and counts as naming something, so "mine" is not added twice.
  assert.deepEqual(await sent({ projects: '@me, my-org' }), built('', ' user:@me user:my-org'));
  assert.deepEqual(await sent({ projects: 'my-org,@me' }), built('', ' user:my-org user:@me'));
  assert.deepEqual(await sent({ repositories: '@me' }), built(' user:@me', ' user:@me'));
  assert.deepEqual(await sent({ repositories: '@me, -noisy', projects: 'side-org' }), built(' user:@me -user:noisy', ' user:side-org'));
  // The same forms are read in both lists: links (http or https), an @ before an owner, owner/* and a trailing slash, with commas, spaces or tabs between.
  const forms = 'octocat/hello-world,  https://github.com/my-org , http://github.com/old-org/site\t-my-org/archive @solo/*, !noisy, team/';
  const scope = ' repo:octocat/hello-world user:my-org repo:old-org/site -repo:my-org/archive user:solo -user:noisy user:team';
  assert.deepEqual(await sent({ projects: forms }), built('', scope));
  assert.deepEqual(await sent({ repositories: forms }), built(scope, scope));
  assert.deepEqual(await sent({ repositories: 'work-org', projects: forms }), built(' user:work-org', scope));
  // Quotes and backslashes typed into the list cannot break out of the query.
  assert.deepEqual(await sent({ projects: 'a/b" OR \\' }), built('', ' repo:a/b user:or'));
  // Extra filters, hidden drafts and the order shape the two searches as they do the others; issues have no drafts.
  const tuned = await queries({ projects: 'my-org', filters: ' -label:x ', drafts: 'hide', sort: 'created-asc' });
  assert.equal(tuned.issues, 'is:issue is:open user:my-org archived:false -label:x sort:created-asc');
  assert.equal(tuned.incoming, 'is:pr is:open -author:@me draft:false user:my-org archived:false -label:x sort:created-asc');
  assert.equal(tuned.reviews, 'is:pr is:open review-requested:@me draft:false archived:false -label:x sort:created-asc');
  const mine = await queries({ filters: '-label:x', drafts: 'hide' });
  assert.equal(mine.issues, 'is:issue is:open user:@me archived:false -label:x sort:updated-desc');
  assert.equal(mine.incoming, 'is:pr is:open -author:@me draft:false user:@me archived:false -label:x sort:updated-desc');
  // Projects do not bring back a section that is switched off, and custom searches are not scoped by either list.
  assert.deepEqual(await queries({ reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off', repositories: 'work-org', projects: 'my-org', custom_1_query: 'is:issue label:bug' }), { custom_1: 'is:issue label:bug sort:updated-desc' });
  assert.deepEqual(Object.keys(await queries({ issues: 'off', projects: 'my-org' })), ['reviews', 'mine', 'assigned', 'assigned_prs', 'incoming']);
});

test('tabs become spaces and every search survives into a valid JSON body', async () => {
  const off = { reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off' };
  // A raw tab is not allowed inside a JSON string.
  const tabbed = await poll({ ...off, custom_1_query: 'is:issue label:bug\tlabel:ui\t"two\twords"', custom_2_query: 'is:pr label:x\t\tlabel:y sort:created-asc' });
  assert.ok(!tabbed.body.includes('\t'));
  assert.equal(tabbed.json.variables.custom_1, 'is:issue label:bug label:ui "two words" sort:updated-desc');
  assert.equal(tabbed.json.variables.custom_2, 'is:pr label:x  label:y sort:created-asc');
  assert.deepEqual(Object.keys(tabbed.json.variables), ['n', 'custom_1', 'custom_2']);
  const filtered = await poll({ filters: '-label:x\t-label:"on\thold"', repositories: 'a/b\tc', projects: 'd\te/f' });
  assert.ok(!filtered.body.includes('\t'));
  assert.equal(filtered.json.variables.mine, 'is:pr is:open author:@me repo:a/b user:c archived:false -label:x -label:"on hold" sort:updated-desc');
  assert.equal(filtered.json.variables.issues, 'is:issue is:open user:d repo:e/f archived:false -label:x -label:"on hold" sort:updated-desc');
  // Quotes and backslashes arrive as typed: at the start, in the middle, doubled, side by side and at the end of a search.
  const exact = { ...off, custom_1_query: '"quoted start" is:issue in:title "C:\\temp\\new" \\\\server "" label:"end"', custom_2_query: 'is:pr label:"a \\"b\\" c" sort:created-asc label:"last"' };
  const sent = await poll(exact);
  assert.deepEqual(sent.json.variables, { n: 20, custom_1: `${exact.custom_1_query} sort:updated-desc`, custom_2: exact.custom_2_query });
  const filters = '-label:"on hold" in:title "C:\\x" -label:"last"';
  const built = await poll({ filters });
  assert.equal(built.json.variables.reviews, `is:pr is:open review-requested:@me archived:false ${filters} sort:updated-desc`);
  assert.equal(built.json.variables.incoming, `is:pr is:open -author:@me user:@me archived:false ${filters} sort:updated-desc`);
  assert.equal(built.json.variables.assigned_prs, `is:open assignee:@me archived:false ${filters} sort:updated-desc is:pr`);
  // Whatever is typed, the body parses and every search is sent as a string; a lone backslash at the very end may be dropped.
  const awkward = ['"', '\\', '\\\\', '"\\', '\\"', 'is:issue "', 'is:issue \\', 'is:pr sort:created-asc \\', 'is:pr sort:created-asc "', '{"x":1}', '","variables":{}', 'is:issue }}{{ n }}', "is:issue 'single'", 'is:issue é ü 日本'];
  for (const text of awkward) {
    for (const fields of [{ ...off, custom_1_query: text }, { ...off, custom_2_query: text }, { filters: text }]) {
      const request = await renderPolling(plugin, { fields: { ...blank, github_token: 'ghp_test', ...fields } });
      let json;
      assert.doesNotThrow(() => { json = JSON.parse(request.body); }, `${JSON.stringify(fields)}: ${request.body}`);
      assert.equal(json.variables.n, 20, JSON.stringify(fields));
      const searches = Object.entries(json.variables).filter(([name]) => name !== 'n');
      assert.ok(searches.length >= 1 && searches.every(([, value]) => typeof value === 'string'), JSON.stringify(fields));
      // One search per alias the query declares, and no alias left without its text.
      assert.equal(json.query.split(':search(').length - 1, searches.length, JSON.stringify(fields));
      for (const [name] of searches) assert.ok(json.query.includes(`$${name}:String!`) && json.query.includes(`${name}:search(query:$${name},`), `${JSON.stringify(fields)} ${name}`);
      const typed = text.trim();
      const kept = typed.endsWith('\\') && !typed.endsWith('\\\\') ? typed.slice(0, -1).trim() : typed;
      if (fields.filters === undefined) assert.ok(searches.every(([, value]) => value.startsWith(kept) || value.startsWith(typed)), `${JSON.stringify(fields)}: ${JSON.stringify(searches)}`);
      else assert.ok(searches.every(([, value]) => value.includes(` archived:false ${kept}`) || value.includes(` archived:false ${typed}`)), `${JSON.stringify(fields)}: ${JSON.stringify(searches)}`);
    }
  }
});

// Reported: the polling body looks for is:issue / is:pr between spaces before it turns tabs into spaces, so a tab beside one
// hides it and the search is sent as two halves, each with a second, contradictory type. Not yet fixed in settings.yml.
test('a tab beside is:issue or is:pr still counts as naming issues or pull requests', async () => {
  const off = { reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off' };
  assert.deepEqual(await queries({ ...off, custom_1_query: 'is:issue\tlabel:bug', custom_2_query: 'is:open\tis:pr\tlabel:x sort:created-asc' }),
    { custom_1: 'is:issue label:bug sort:updated-desc', custom_2: 'is:open is:pr label:x sort:created-asc' });
});

test('a repository list that only leaves things out still searches your own repositories', async () => {
  const left = await queries({ repositories: '-my-org/archive, !noisy', issues: 'on' });
  assert.equal(left.incoming, 'is:pr is:open -author:@me user:@me -repo:my-org/archive -user:noisy archived:false sort:updated-desc');
  assert.equal(left.issues, 'is:issue is:open user:@me -repo:my-org/archive -user:noisy archived:false sort:updated-desc');
  // One named owner is enough to drop the fallback.
  const named = await queries({ repositories: 'my-org, -my-org/archive', issues: 'on' });
  assert.equal(named.incoming, 'is:pr is:open -author:@me user:my-org -repo:my-org/archive archived:false sort:updated-desc');
  assert.equal(named.issues, 'is:issue is:open user:my-org -repo:my-org/archive archived:false sort:updated-desc');
});

test('a section with a list of its own looks there instead of in Repositories', async () => {
  const fields = { repositories: 'my-org', mentions: 'on', reviews_repositories: 'flint-fyi/flint, -flint-fyi/old', assigned_repositories: '*', mentions_repositories: '-my-org/noise', filters: 'label:bug' };
  const sent = await queries(fields);
  assert.equal(sent.reviews, 'is:pr is:open review-requested:@me repo:flint-fyi/flint -repo:flint-fyi/old archived:false label:bug sort:updated-desc');
  // A section without one keeps the general list.
  assert.equal(sent.mine, 'is:pr is:open author:@me user:my-org archived:false label:bug sort:updated-desc');
  // A star alone means everywhere.
  assert.equal(sent.assigned, 'is:open assignee:@me archived:false label:bug sort:updated-desc is:issue');
  // A list that only leaves things out replaces the general one too.
  assert.equal(sent.mentions, 'is:open mentions:@me -repo:my-org/noise archived:false label:bug sort:updated-desc is:issue');
  // A star with exclusions is everywhere but those.
  assert.equal((await queries({ repositories: 'my-org', mine_repositories: '*, -my-org/fork' })).mine, 'is:pr is:open author:@me -repo:my-org/fork archived:false sort:updated-desc');
});

test('open issues and incoming pull requests each take their own list, then Projects to watch, then Repositories', async () => {
  const sent = await queries({ repositories: 'my-org', projects: 'my-org/site', issues_repositories: 'octocat/hello-world', incoming_repositories: '-my-org/site' });
  assert.equal(sent.issues, 'is:issue is:open repo:octocat/hello-world archived:false sort:updated-desc');
  // Only exclusions: your own repositories, except those.
  assert.equal(sent.incoming, 'is:pr is:open -author:@me user:@me -repo:my-org/site archived:false sort:updated-desc');
  const fallen = await queries({ repositories: 'my-org', projects: 'my-org/site', issues_repositories: '*' });
  // A star never opens these two to all of GitHub.
  assert.equal(fallen.issues, 'is:issue is:open repo:my-org/site archived:false sort:updated-desc');
  assert.equal(fallen.incoming, 'is:pr is:open -author:@me repo:my-org/site archived:false sort:updated-desc');
  assert.equal((await queries({ repositories: 'my-org' })).issues, 'is:issue is:open user:my-org archived:false sort:updated-desc');
});

test('four custom searches are sent, each as written', async () => {
  const off = { reviews: 'off', mine: 'off', assigned: 'off', issues: 'off', incoming: 'off' };
  const sent = await queries({ ...off, custom_1_query: 'is:issue a', custom_2_query: 'is:pr b', custom_3_query: 'is:issue label:"c d" sort:created-asc', custom_4_query: 'label:e' });
  assert.deepEqual(sent, { custom_1: 'is:issue a sort:updated-desc', custom_2: 'is:pr b sort:updated-desc', custom_3: 'is:issue label:"c d" sort:created-asc', custom_4: 'label:e sort:updated-desc is:issue', custom_4_prs: 'label:e sort:updated-desc is:pr' });
});

test('every setting added for sections is optional', () => {
  const fields = Object.fromEntries(plugin.settings.custom_fields.map(field => [field.keyname, field]));
  for (const key of ['reviews', 'mine', 'assigned', 'mentions', 'issues', 'incoming']) for (const kind of ['title', 'repositories']) assert.equal(fields[`${key}_${kind}`].optional, true, `${key}_${kind}`);
  for (const key of ['section_order', 'custom_3_title', 'custom_3_query', 'custom_4_title', 'custom_4_query']) assert.equal(fields[key].optional, true, key);
});

test('a repository list takes whatever GitHub hands you to paste', async () => {
  for (const pasted of ['o/r', 'https://github.com/o/r', 'HTTPS://GitHub.com/O/R', 'https://www.github.com/o/r/', 'github.com/o/r', 'git@github.com:o/r.git', 'https://github.com/o/r.git', 'https://github.com/o/r/pulls', 'repo:o/r']) {
    assert.equal((await queries({ repositories: pasted })).mine, 'is:pr is:open author:@me repo:o/r archived:false sort:updated-desc', pasted);
  }
  assert.equal((await queries({ repositories: 'org:one; two\r\n-repo:two/x.git' })).mine, 'is:pr is:open author:@me user:one user:two -repo:two/x archived:false sort:updated-desc');
});

test('a line break in a text setting neither breaks the request nor spills into another search', async () => {
  const sent = await queries({ filters: 'label:a\r\nlabel:b', custom_1_query: 'is:issue a\nb', custom_2_query: 'is:pr c\r\n' });
  assert.match(sent.mine, / label:a +label:b sort:updated-desc$/);
  assert.equal(sent.custom_1, 'is:issue a b sort:updated-desc');
  assert.equal(sent.custom_2, 'is:pr c sort:updated-desc');
});
