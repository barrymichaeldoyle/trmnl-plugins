import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../src/transform.js', import.meta.url), 'utf8');
const fixture = async name => JSON.parse(await readFile(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
const NOW = '2026-12-18T14:00:00Z';
const HOUR = 3600000;

// Runs the transform the way TRMNL's default runtime does, at a fixed moment.
function run(input, { now = NOW, options = {}, offset = 0, intl = true } = {}) {
  const time = Date.parse(now);
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const trmnl = { user: { utc_offset: offset }, plugin_settings: { custom_fields_values: options } };
  return JSON.parse(JSON.stringify(runInNewContext(`${source}\ntransform(input)`, { input: { ...input, trmnl }, Date: FixedDate, Intl: intl ? Intl : undefined }, { timeout: 1000 })));
}

const ago = hours => new Date(Date.parse(NOW) - hours * HOUR).toISOString();
const pull = (number, extra = {}) => ({ __typename: 'PullRequest', number, title: `Pull ${number}`, updatedAt: ago(extra.hours ?? 1), createdAt: ago(extra.opened ?? 50), isDraft: false, reviewDecision: null, mergeable: 'MERGEABLE',
  repository: { nameWithOwner: 'acme/app' }, author: { login: 'sam' }, comments: { totalCount: 0 }, labels: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] }, ...extra.node });
const issue = (number, extra = {}) => ({ __typename: 'Issue', number, title: `Issue ${number}`, updatedAt: ago(extra.hours ?? 1), createdAt: ago(extra.opened ?? 50), repository: { nameWithOwner: 'acme/app' }, author: { login: 'sam' }, comments: { totalCount: 0 }, labels: { nodes: [] }, ...extra.node });
const inbox = sections => ({ data: { viewer: { login: 'kit' }, ...Object.fromEntries(Object.entries(sections).map(([key, nodes]) => [key, Array.isArray(nodes) ? { issueCount: nodes.length, nodes } : nodes])) } });
const titles = result => result.groups.map(group => group.items.map(item => item.title));
const list = (sections, options = {}) => run(inbox(sections), { options });
const times = (length, make) => Array.from({ length }, (unused, index) => make(index + 1));
// The measured figures the transform shares rows by, read from the source so
// that the invariants below survive a new measurement.
// A screen's room is its measured lines less the sliver the transform holds back.
const measured = JSON.parse(JSON.stringify(runInNewContext(`${source}\n({ CAPACITY, HEADING, MARGIN })`)));
const { HEADING } = measured;
const room = (view, line, screen) => measured.CAPACITY[view][line][screen] - measured.MARGIN;

test('the default screen lists every section in order, latest first, with state, repository and age', async () => {
  const result = run(await fixture('inbox'), { offset: 7200 });
  assert.equal(result.status, 'ok');
  assert.equal(result.login, 'marlowe');
  assert.equal(result.updated_at, 'Updated 16:00');
  // What is assigned comes first by default, then your pull requests, then review requests; the open issues and other people's pull requests follow.
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.count_label]), [['Assigned', '3'], ['Your PRs', '4'], ['Reviews', '3'], ['Issues', '2'], ['Incoming', '2']]);
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Assigned to you', '3'], ['Your pull requests', '4'], ['Review requests', '3'], ['Open issues', '2'], ['Incoming pull requests', '2']]);
  assert.deepEqual(result.groups[0].items.map(item => [item.g, item.level, item.word, item.title]), [[9, 0, 'ISSUE', 'Bookings made at midnight UTC land on the wrong day'], [9, 0, 'ISSUE', 'Search ignores words with apostrophes'], [8, 0, 'OPEN', 'Document the tile cache settings']]);
  assert.deepEqual(result.groups[1].items.map(item => [item.word, item.where, item.age]), [['CHANGES', 'harbor-api', '1h'], ['APPROVED', 'fieldnotes', '5h'], ['RUNNING', 'atlas', '1d'], ['DRAFT', 'design-tokens', '2d']]);
  // A request for your review is drawn as one, whatever state the pull request is in: the second has failing checks.
  assert.deepEqual(result.groups[2].items.map(item => [item.g, item.level, item.word, item.title]), [[4, 1, 'REVIEW', 'Cache tile lookups behind a read-through layer'], [4, 1, 'REVIEW', 'Return 409 when a booking overlaps an existing hold'], [4, 1, 'REVIEW', 'Bump the map renderer to 4.2 and drop the WebGL1 fallback']]);
  assert.deepEqual(result.groups[3].items.map(item => [item.g, item.level, item.word, item.where, item.age, item.title]), [[9, 0, 'ISSUE', 'fieldnotes', '6h', 'Export loses the tags on archived notes'], [9, 0, 'ISSUE', 'fieldnotes', '3d', 'Write the import guide']]);
  assert.deepEqual(result.groups[4].items.map(item => [item.g, item.level, item.word, item.where, item.age, item.title]), [[8, 0, 'OPEN', 'fieldnotes', '4h', 'Sort the tag list alphabetically'], [8, 0, 'OPEN', 'fieldnotes', '1d', 'Bump the Markdown parser to 3.1']]);
  // The default details leave no second line: the repository has its own column.
  assert.ok(result.groups.every(group => group.items.every(item => item.meta === '' && item.line === item.where)));
  assert.deepEqual([result.total, result.listed], [14, 14]);
  // No item is singled out above the others.
  assert.ok(!('next' in result) && !('queue' in result));
  assert.ok(result.show_list && !result.all_clear && !result.incomplete);
});

test('the first section chosen moves its whole group to the top, and changes nothing inside it', async () => {
  const result = run(await fixture('inbox'), { options: { priority: 'reviews' } });
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.count_label]), [['Reviews', '3'], ['Your PRs', '4'], ['Assigned', '3'], ['Issues', '2'], ['Incoming', '2']]);
  assert.deepEqual(result.groups[0].items.map(item => [item.word, item.age]), [['REVIEW', '2h'], ['REVIEW', '7h'], ['REVIEW', '1d']]);
  const usual = run(await fixture('inbox'));
  assert.deepEqual(result.groups[0].items.map(item => item.title), usual.groups[2].items.map(item => item.title));
  assert.deepEqual(run(await fixture('inbox'), { options: { priority: 'mine' } }).counts.map(entry => entry.label), ['Your PRs', 'Assigned', 'Reviews', 'Issues', 'Incoming']);
});

test('the three personal sections are drawn in the order of what matters most, and the rest follow as listed', () => {
  // Handed over in an order of their own, to show that the order comes from the setting.
  const sections = { custom_2: [issue(8)], incoming: [pull(6)], custom_1: [issue(7)], issues: [issue(5)], mentions: [issue(4)], assigned: [issue(3)], mine: [pull(2)], reviews: [pull(1)] };
  const order = priority => { const result = list(sections, priority === undefined ? {} : { priority }); return [result.counts.map(entry => entry.key), result.groups.map(group => group.heading)]; };
  const rest = ['mentions', 'issues', 'incoming', 'custom_1', 'custom_2'];
  const headings = ['Mentions', 'Open issues', 'Incoming pull requests', 'Custom search', 'Custom search 2'];
  assert.deepEqual(order('assigned'), [['assigned', 'mine', 'reviews', ...rest], ['Assigned to you', 'Your pull requests', 'Review requests', ...headings]]);
  assert.deepEqual(order('reviews'), [['reviews', 'mine', 'assigned', ...rest], ['Review requests', 'Your pull requests', 'Assigned to you', ...headings]]);
  assert.deepEqual(order('mine'), [['mine', 'assigned', 'reviews', ...rest], ['Your pull requests', 'Assigned to you', 'Review requests', ...headings]]);
  // Assigned first is the default, for a new install and for a value that is not offered.
  for (const priority of [undefined, '', 'unknown']) assert.deepEqual(order(priority), order('assigned'), String(priority));
  assert.deepEqual(list(sections).counts.map(entry => [entry.label, entry.title]).slice(5, 6), [['Incoming', 'Incoming pull requests']]);
  // A section that is switched off leaves the others in the same order.
  const some = priority => list({ incoming: [pull(6)], reviews: [pull(1)], assigned: [issue(3)] }, { priority }).counts.map(entry => entry.key);
  assert.deepEqual([some('assigned'), some('reviews'), some('mine')], [['assigned', 'reviews', 'incoming'], ['reviews', 'assigned', 'incoming'], ['assigned', 'reviews', 'incoming']]);
});

test('an item appears once, in the first section drawn that lists it, while counts stay as GitHub reports them', () => {
  const sections = { mine: [pull(1), pull(2)], assigned: [pull(2), issue(3)] };
  // Assigned is drawn first by default, so the pull request both sections found is listed there.
  const listed = list(sections);
  assert.deepEqual(listed.counts.map(entry => [entry.key, entry.count]), [['assigned', 2], ['mine', 2]]);
  assert.deepEqual(titles(listed), [['Pull 2', 'Issue 3'], ['Pull 1']]);
  // With your pull requests first it is listed with them instead.
  const yours = list(sections, { priority: 'mine' });
  assert.deepEqual(yours.counts.map(entry => [entry.key, entry.count]), [['mine', 2], ['assigned', 2]]);
  assert.deepEqual(titles(yours), [['Pull 1', 'Pull 2'], ['Issue 3']]);
  assert.deepEqual([listed.total, listed.listed], [4, 3]);
});

test('each row has one state, and pull request status follows one order of precedence', () => {
  const state = (node, section = 'mine') => { const row = list({ [section]: [pull(1, { node })] }).groups[0].items[0]; return [row.word, row.g, row.level]; };
  const checks = value => ({ commits: { nodes: [{ commit: { statusCheckRollup: value && { state: value } } }] } });
  assert.deepEqual(state({ isDraft: true, reviewDecision: 'CHANGES_REQUESTED', ...checks('FAILURE') }), ['DRAFT', 7, 0]);
  assert.deepEqual(state({ reviewDecision: 'CHANGES_REQUESTED', ...checks('FAILURE') }), ['CHANGES', 0, 2]);
  assert.deepEqual(state({ reviewDecision: 'APPROVED', ...checks('FAILURE') }), ['FAILING', 1, 2]);
  assert.deepEqual(state({ reviewDecision: 'APPROVED', ...checks('ERROR') }), ['FAILING', 1, 2]);
  assert.deepEqual(state({ reviewDecision: 'APPROVED', mergeable: 'CONFLICTING' }), ['CONFLICT', 2, 2]);
  assert.deepEqual(state({ reviewDecision: 'APPROVED', ...checks('PENDING') }), ['APPROVED', 3, 1]);
  assert.deepEqual(state({ reviewDecision: 'REVIEW_REQUIRED', ...checks('PENDING') }), ['RUNNING', 5, 0]);
  assert.deepEqual(state({ reviewDecision: 'REVIEW_REQUIRED' }), ['WAITING', 6, 0]);
  // A token without access to commit statuses gets no rollup; the row still renders.
  assert.deepEqual(state(checks(null)), ['OPEN', 8, 0]);
  assert.deepEqual(state({ commits: null }), ['OPEN', 8, 0]);
  // A review request is the reader's move whatever state the pull request is in: that state is its author's to fix.
  assert.deepEqual(state({}, 'reviews'), ['REVIEW', 4, 1]);
  assert.deepEqual(state({ reviewDecision: 'REVIEW_REQUIRED', ...checks('PENDING') }, 'reviews'), ['REVIEW', 4, 1]);
  for (const node of [checks('FAILURE'), checks('ERROR'), { reviewDecision: 'CHANGES_REQUESTED' }, { mergeable: 'CONFLICTING' }, { reviewDecision: 'APPROVED' }, checks('PENDING')]) assert.deepEqual(state(node, 'reviews'), ['REVIEW', 4, 1], JSON.stringify(node));
  // Only a draft says so instead.
  assert.deepEqual(state({ isDraft: true }, 'reviews'), ['DRAFT', 7, 0]);
  assert.deepEqual(state({ isDraft: true, ...checks('FAILURE') }, 'reviews'), ['DRAFT', 7, 0]);
  // Anywhere else, someone else's pull request shows its state.
  for (const section of ['assigned', 'mentions', 'incoming', 'custom_1']) {
    assert.deepEqual(state(checks('FAILURE'), section), ['FAILING', 1, 2], section);
    assert.deepEqual(state({ reviewDecision: 'CHANGES_REQUESTED' }, section), ['CHANGES', 0, 2], section);
    assert.deepEqual(state({ mergeable: 'CONFLICTING' }, section), ['CONFLICT', 2, 2], section);
    assert.deepEqual(state({ reviewDecision: 'APPROVED' }, section), ['APPROVED', 3, 1], section);
  }
  // A request found by another section too is still a request, wherever it is drawn.
  const failing = pull(1, { node: checks('FAILURE') });
  for (const other of ['assigned', 'mentions', 'incoming']) {
    const result = list({ [other]: [failing], reviews: [failing] });
    assert.deepEqual(result.groups.flatMap(group => group.items.map(item => [item.word, item.g, item.level])), [['REVIEW', 4, 1]], other);
    const draft = pull(1, { node: { isDraft: true, ...checks('FAILURE') } });
    assert.deepEqual(list({ [other]: [draft], reviews: [draft] }).groups.flatMap(group => group.items.map(item => item.word)), ['DRAFT'], other);
  }
  // Awaiting review is said of your own pull requests only.
  assert.deepEqual(state({ reviewDecision: 'REVIEW_REQUIRED' }, 'assigned'), ['OPEN', 8, 0]);
  const row = list({ assigned: [issue(2)] }).groups[0].items[0];
  assert.deepEqual([row.word, row.g, row.level], ['ISSUE', 9, 0]);
});

test('"needing action" keeps changes requested, failing checks, conflicts and approvals, and marks a partial count', () => {
  const nodes = [pull(1, { node: { reviewDecision: 'CHANGES_REQUESTED' } }), pull(2), pull(3, { node: { reviewDecision: 'APPROVED' } }), pull(4, { node: { isDraft: true } }), pull(5, { node: { mergeable: 'CONFLICTING' } })];
  const listed = list({ mine: nodes }, { mine: 'attention' });
  assert.deepEqual(titles(listed), [['Pull 1', 'Pull 3', 'Pull 5']]);
  assert.equal(listed.counts[0].count_label, '3');
  const result = run(inbox({ mine: { issueCount: 40, nodes } }), { options: { mine: 'attention' } });
  assert.equal(result.counts[0].count_label, '3+');
  assert.equal(result.groups[0].count_label, '3+');
});

test('hidden drafts leave mixed sections and their counts', () => {
  const result = list({ assigned: { issueCount: 9, nodes: [pull(1, { node: { isDraft: true } }), issue(2), pull(3)] } }, { drafts: 'hide' });
  assert.deepEqual(titles(result), [['Issue 2', 'Pull 3']]);
  assert.equal(result.counts[0].count, 8);
  // Drafts past the fetched page cannot be taken off, so the figure says it is approximate; a whole page is exact.
  assert.equal(result.counts[0].count_label, '~8');
  assert.equal(list({ custom_1: [pull(1, { node: { isDraft: true } }), pull(3)] }, { drafts: true, custom_1_query: 'is:pr' }).counts[0].count_label, '1');
});

test('details choose the repository column, the second line and the age, and "none" leaves the title alone', () => {
  const node = { author: { login: 'renovate[bot]' }, comments: { totalCount: 4 }, labels: { nodes: [{ name: 'bug' }, { name: 'ui' }, { name: 'p3' }] }, reviewDecision: 'APPROVED' };
  const row = details => { const { where, meta, line, age } = list({ reviews: [pull(7, { hours: 30, node })] }, { details }).groups[0].items[0]; return { where, meta, line, age }; };
  const standard = { where: 'app', meta: '', line: 'app', age: '1d' };
  assert.deepEqual(row(undefined), standard);
  assert.deepEqual(row([]), standard);
  assert.deepEqual(row('unknown'), standard);
  assert.deepEqual(row(['repo', 'owner']), { where: 'acme/app', meta: '', line: 'acme/app', age: '' });
  assert.deepEqual(row('number,author,age,comments,labels'), { where: '#7', meta: 'renovate · 4 comments · bug · ui', line: '#7 · renovate · 4 comments · bug · ui', age: '1d' });
  assert.deepEqual(row(' Repo , NUMBER '), { where: 'app #7', meta: '', line: 'app #7', age: '' });
  assert.deepEqual(row(['Status']), { where: '', meta: '', line: '', age: '' });
  assert.deepEqual(row(['none']), { where: '', meta: '', line: '', age: '' });
  // One comment is singular, and none is not mentioned.
  const comments = totalCount => list({ reviews: [pull(7, { node: { comments: { totalCount } } })] }, { details: 'comments' }).groups[0].items[0].meta;
  assert.deepEqual([0, 1, 2].map(comments), ['', '1 comment', '2 comments']);
  // The status detail decides whether the full view spells the state out; the glyph stays either way.
  const words = details => list({ reviews: [pull(7, { node })] }, { details }).cls.full.word;
  assert.equal(words(['Status']), 'portrait:hidden lg:flex lg:portrait:flex');
  assert.equal(words(undefined), 'portrait:hidden lg:flex lg:portrait:flex');
  assert.equal(words(['repo']), 'hidden portrait:hidden lg:hidden lg:portrait:hidden');
  const bare = list({ reviews: [pull(7, { node })] }, { details: ['none'] });
  assert.equal(bare.cls.full.word, 'hidden portrait:hidden lg:hidden lg:portrait:hidden');
  // It is a review request, approved by someone else or not.
  assert.deepEqual([bare.groups[0].items[0].word, bare.groups[0].items[0].g], ['REVIEW', 4]);
});

test('grouping by repository or not at all merges the sections in the chosen order, and plain rows name their section', () => {
  const sections = { reviews: [pull(1, { hours: 5, node: { repository: { nameWithOwner: 'acme/app' } } }), pull(2, { hours: 1, node: { repository: { nameWithOwner: 'acme/site' } } })], assigned: [issue(3, { hours: 3, opened: 500, node: { repository: { nameWithOwner: 'acme/app' }, comments: { totalCount: 9 } } })] };
  const byRepo = list(sections, { group_by: 'repository' });
  assert.equal(byRepo.grouping, 'repository');
  // The heading names the repository, so the rows do not repeat it.
  assert.deepEqual(byRepo.groups.map(group => [group.heading, group.count_label, group.items.map(item => [item.word, item.where, item.title, item.age])]),
    [['site', '1', [['REVIEW', '', 'Pull 2', '1h']]], ['app', '2', [['ASSIGNED', '', 'Issue 3', '3h'], ['REVIEW', '', 'Pull 1', '5h']]]]);
  assert.deepEqual(list(sections, { group_by: 'repository', details: 'number' }).groups[1].items.map(item => item.where), ['#3', '#1']);
  assert.deepEqual(list(sections, { group_by: 'repository', details: ['owner', 'repo'] }).groups.map(group => group.heading), ['acme/site', 'acme/app']);
  const flat = options => titles(list(sections, { group_by: 'none', ...options }))[0];
  assert.deepEqual(flat({}), ['Pull 2', 'Issue 3', 'Pull 1']);
  assert.deepEqual(flat({ sort: 'created-asc' }), ['Issue 3', 'Pull 1', 'Pull 2']);
  assert.deepEqual(flat({ sort: 'created-desc' }), ['Pull 1', 'Pull 2', 'Issue 3']);
  assert.deepEqual(flat({ sort: 'comments-desc' }), ['Issue 3', 'Pull 2', 'Pull 1']);
  const merged = list(sections, { group_by: 'none' });
  assert.deepEqual(merged.groups.map(group => [group.heading, group.count_label]), [['', '']]);
  assert.deepEqual(merged.groups[0].items.map(item => [item.word, item.where]), [['REVIEW', 'site'], ['ASSIGNED', 'app'], ['REVIEW', 'app']]);
  // Under a section heading the same plain rows say what they are instead.
  const plain = { mine: [pull(4)], issues: [issue(5)], custom_1: [issue(6)] };
  const word = options => list(plain, options).groups.flatMap(group => group.items.map(item => item.word)).sort();
  assert.deepEqual(word({}), ['ISSUE', 'ISSUE', 'OPEN']);
  assert.deepEqual(word({ group_by: 'none' }), ['CUSTOM', 'ISSUE', 'YOURS']);
  // A long section name is cut to ten characters, without a space left hanging.
  assert.deepEqual(word({ group_by: 'repository', custom_1_title: 'Help wanted' }), ['HELP WANTE', 'ISSUE', 'YOURS']);
  assert.deepEqual(word({ group_by: 'none', custom_1_title: 'Open bugs to fix' }), ['ISSUE', 'OPEN BUGS', 'YOURS']);
});

test('ages are short and follow the sort field', () => {
  const at = (hours, options) => list({ reviews: [pull(1, { hours, opened: 24 * 400 })] }, options).groups[0].items[0].age;
  assert.deepEqual([0, 0.5, 3, 47, 24 * 13, 24 * 20, 24 * 90].map(hours => at(hours)), ['now', '30m', '3h', '1d', '13d', '2w', '3mo']);
  assert.equal(at(3, { sort: 'created-desc' }), '1y');
  assert.equal(at(3, { sort: 'created-asc' }), '1y');
  assert.equal(at(3, { sort: 'comments-desc' }), '3h');
  assert.equal(at(3, { details: ['repo'] }), '');
});

test('recent activity is marked inside the chosen window, a day unless told otherwise, and not at all when switched off', () => {
  const sections = { reviews: [pull(1, { hours: 0.5 }), pull(2, { hours: 3 }), pull(3, { hours: 12 }), pull(4, { hours: 30 })] };
  const fresh = highlight => list(sections, highlight === undefined ? {} : { highlight }).groups[0].items.map(item => item.fresh);
  // A new install marks the last 24 hours.
  assert.deepEqual(fresh(undefined), [true, true, true, false]);
  assert.deepEqual(fresh(''), [true, true, true, false]);
  assert.deepEqual(fresh('off'), [false, false, false, false]);
  assert.deepEqual(fresh('1'), [true, false, false, false]);
  assert.deepEqual(fresh('4'), [true, true, false, false]);
  assert.deepEqual(fresh('24'), [true, true, true, false]);
  // The window is closed at its edge: exactly a day old is still recent, a minute more is not.
  assert.deepEqual(list({ reviews: [pull(1, { hours: 24 }), pull(2, { hours: 24 + 1 / 60 })] }).groups[0].items.map(item => item.fresh), [true, false]);
});

test('custom sections take their titles from settings and titles lose emoji', () => {
  const sections = { custom_1: [issue(1, { node: { title: '🚀  Ship   it ✨' } })], custom_2: [issue(2)] };
  const options = { custom_1_title: 'Good first issues 🌱' };
  const result = list(sections, options);
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.title]), [['Good first issues', 'Good first issues'], ['Custom 2', 'Custom search 2']]);
  assert.deepEqual(result.groups.map(group => group.heading), ['Good first issues', 'Custom search 2']);
  assert.equal(result.groups[0].items[0].title, 'Ship it');
});

test('incoming pull requests carry their own heading, figure and word', () => {
  // The section, its heading, its figure and the word on a row that has no section heading above it.
  const one = list({ incoming: { issueCount: 16, nodes: [pull(1), pull(2, { node: { isDraft: true } })] } });
  assert.deepEqual(one.counts, [{ key: 'incoming', label: 'Incoming', title: 'Incoming pull requests', count: 16, count_label: '16' }]);
  assert.deepEqual(one.groups.map(group => [group.heading, group.count_label, group.items.map(item => [item.word, item.g, item.level])]), [['Incoming pull requests', '16', [['OPEN', 8, 0], ['DRAFT', 7, 0]]]]);
  assert.deepEqual(list({ incoming: [pull(1)] }, { group_by: 'none' }).groups[0].items.map(item => item.word), ['INCOMING']);
  // Hidden drafts leave the section and its figure.
  const hidden = list({ incoming: { issueCount: 16, nodes: [pull(1), pull(2, { node: { isDraft: true } })] } }, { drafts: 'hide' });
  assert.deepEqual([titles(hidden), hidden.counts[0].count], [[['Pull 1']], 15]);
});

// shorten() keeps most - 2 characters before the dots, so a cut that finds no space late enough comes out
// one character over its limit. Reported; the assertions allow that one character until it is settled.
const SCREENS = ['OG landscape', 'OG portrait', 'X landscape', 'X portrait'];
const VIEWS = ['full', 'half_horizontal', 'half_vertical', 'quadrant'];
const PREFIXES = ['', 'portrait:', 'lg:', 'lg:portrait:'];
// The rows of each group a screen shows, read back from the visibility bits.
const shown = (result, view, screen) => result.groups.map(group => group.items.filter(item => item.v[VIEWS.indexOf(view)] & 1 << screen).length);
// Rows to a line on one screen, from the grid classes the view is given, and groups side by side.
const columns = (result, view, screen, key) => Number(/grid--cols-(\d)$/.exec(result.cls[view][key].split(' ')[screen])[1]);
const across = (result, view, screen) => columns(result, view, screen, 'grid');
const abreast = (result, view, screen) => columns(result, view, screen, 'board');
const grid = cols => PREFIXES.map((prefix, screen) => `${prefix}grid--cols-${cols[screen]}`).join(' ');
const ONE_COLUMN = grid([1, 1, 1, 1]);
// The full view draws meta as a second line; the narrow view moves the repository there too; the small ones have one line.
const lineOf = (result, view) => (result.groups.some(group => group.items.some(item => (view === 'full' ? item.meta : view === 'half_vertical' && item.line))) ? 0 : 1);
const headingOf = (result, view) => (result.groups.some(group => group.heading) ? HEADING[lineOf(result, view)] : 0);

// What the sharing rule guarantees on every screen of every view, checked against the measured capacities.
function assertShared(result, label) {
  const sizes = result.groups.map(group => group.items.length);
  for (const view of VIEWS) {
    const slot = VIEWS.indexOf(view);
    const heading = headingOf(result, view);
    const needed = sizes.reduce((sum, size) => sum + size, 0) + sizes.length * heading;
    const rows = [0, 1, 2, 3].map(screen => shown(result, view, screen));
    for (const screen of [0, 1, 2, 3]) {
      const where = `${label}: ${view} ${SCREENS[screen]} shows ${rows[screen]} of ${sizes}`;
      const fit = room(view, lineOf(result, view), screen);
      const cols = across(result, view, screen);
      const beside = abreast(result, view, screen);
      // Only landscape screens that one column overfills use two: rows in the full view, groups in the strip.
      const crowded = screen % 2 === 0 && needed > fit;
      const strip = view === 'half_horizontal' && sizes.length > 1;
      assert.equal(cols, crowded && (view === 'full' || (view === 'half_horizontal' && !strip)) ? 2 : 1, where);
      assert.equal(beside, crowded && strip ? 2 : 1, where);
      const lines = rows[screen].map(count => Math.ceil(count / cols));
      const visible = rows[screen].filter(Boolean).length;
      // Groups side by side are as tall as the taller of the two.
      const tall = [];
      for (let index = 0; index < visible; index += beside) tall.push(Math.max(...lines.slice(index, index + beside)));
      const used = tall.reduce((sum, count) => sum + count, 0) + tall.length * heading;
      assert.ok(used <= fit, `${where}: ${used} lines in ${fit}`);
      // Groups are dropped from the end, never from the middle, and only when one more heading and row would not fit.
      assert.ok(rows[screen].every((count, index) => count > 0 || rows[screen].slice(index).every(later => later === 0)), where);
      assert.ok(visible === sizes.length || (tall.length + 1) * (heading + 1) > fit, where);
      // A group has fewer lines than another only by one, or because it has no more rows.
      rows[screen].forEach((count, index) => assert.ok(count === 0 || count === sizes[index] || lines[index] >= Math.max(...lines) - 1, where));
      // Rows are held back only when less than a line is left (for each pair of groups, where they sit side by side).
      if (rows[screen].some((count, index) => count > 0 && count < sizes[index])) assert.ok(fit - used < (beside === 2 ? tall.length + Math.max(...lines) * (tall.length - 1) + 1 : 1), `${where}: ${used} lines in ${fit}`);
    }
    result.groups.forEach((group, index) => {
      // A row is shown wherever the row after it is; the heading goes with the first row.
      assert.ok(group.items.every((item, position) => position === 0 || (item.v[slot] & ~group.items[position - 1].v[slot]) === 0), `${label}: ${view} group ${index}`);
      assert.equal(group[`head_${view}`], group.items[0].v[slot], `${label}: ${view} group ${index}`);
      assert.equal(group[`take_${view}`], Math.max(...rows.map(counts => counts[index])), `${label}: ${view} group ${index}`);
    });
  }
}

test('every screen shares its lines fairly between groups', async () => {
  const result = run(await fixture('inbox'));
  assertShared(result, 'inbox');
  // On both models every section of a working day has a heading and a row in the two large views.
  for (const view of ['full', 'half_vertical']) for (const screen of [0, 1, 2, 3]) assert.ok(shown(result, view, screen).every(Boolean), `${view} ${SCREENS[screen]}`);
  // The full view shows every row of it.
  for (const screen of [0, 1, 2, 3]) assert.deepEqual(shown(result, 'full', screen), [3, 4, 3, 2, 2], SCREENS[screen]);
  // The strip sets groups side by side in landscape only.
  assert.equal(result.cls.half_horizontal.board, grid([2, 1, 2, 1]));
  for (const view of ['full', 'half_vertical', 'quadrant']) assert.equal(result.cls[view].board, ONE_COLUMN, view);
});

test('a long group cannot crowd out the others, and spare lines are reused', async () => {
  const result = run(await fixture('busy'), { options: { mentions: 'on', issues: 'on' } });
  assert.equal(result.groups.length, 8);
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count_label]), [['assigned', '12'], ['mine', '27'], ['reviews', '14'], ['mentions', '143'], ['issues', '1.2K'], ['incoming', '16'], ['custom_1', '8'], ['custom_2', '6']]);
  // Ten incoming pull requests came back of the sixteen.
  assert.deepEqual(result.groups.map(group => group.items.length), [12, 12, 12, 12, 12, 10, 8, 6]);
  // A short group takes what it has and the long one takes the lines that leaves, whichever is drawn first.
  for (const [sections, short] of [[{ assigned: [issue(1)], mine: times(12, index => pull(index + 9)) }, 0], [{ reviews: [pull(1)], mine: times(12, index => pull(index + 9)) }, 1]]) {
    const uneven = run(inbox(sections));
    for (const view of ['full', 'half_vertical', 'quadrant']) {
      for (const screen of [0, 1, 2, 3]) {
        const rows = shown(uneven, view, screen);
        const left = Math.floor(room(view, lineOf(uneven, view), screen) - 2 * headingOf(uneven, view)) - 1;
        assert.deepEqual([rows[short], rows[1 - short]], [1, Math.min(12, left * across(uneven, view, screen))], `${view} ${SCREENS[screen]}`);
      }
    }
  }
  // The guarantees hold for every fixture under every arrangement.
  const many = inbox({ reviews: times(20, index => pull(index)), mine: times(20, index => pull(index + 100)), assigned: times(20, index => issue(index + 200)), mentions: times(3, index => issue(index + 300)), issues: [issue(400)], incoming: times(5, index => pull(index + 500)) });
  const arrangements = [{}, { priority: 'reviews' }, { priority: 'mine' }, { group_by: 'repository' }, { group_by: 'none' }, { details: 'none' }, { details: 'status,repo,owner,number,author,age,comments,labels' },
    { group_by: 'repository', details: 'status,repo,owner,number,author,age,comments,labels' }, { group_by: 'none', details: 'none' }, { max_items: 3 }, { max_items: 1 }, { mine: 'attention', drafts: 'hide' }];
  for (const [name, data] of [['inbox', await fixture('inbox')], ['busy', await fixture('busy')], ['quiet', await fixture('quiet')], ['clear', await fixture('clear')], ['many', many]]) {
    for (const options of arrangements) assertShared(run(data, { options }), `${name} ${JSON.stringify(options)}`);
  }
  for (const length of [1, 2, 3, 5, 6, 7, 8, 9, 13, 20]) assertShared(run(inbox({ reviews: times(length, index => pull(index)), assigned: times(Math.ceil(length / 3), index => issue(index + 50)) })), `${length} review requests`);
});

test('lists are capped per group, and an ungrouped list may run longer', () => {
  const many = { reviews: times(20, index => pull(index)), mine: times(20, index => pull(index + 100)), assigned: times(20, index => issue(index + 200)) };
  assert.deepEqual(run(inbox(many)).groups.map(group => group.items.length), [12, 12, 12]);
  assert.deepEqual(run(inbox(many)).groups.map(group => group.count_label), ['20', '20', '20']);
  assert.deepEqual(run(inbox(many), { options: { max_items: 4 } }).groups.map(group => group.items.length), [4, 4, 4]);
  assert.deepEqual(run(inbox(many), { options: { max_items: 2 } }).groups.map(group => [group.heading, group.items.map(item => item.title)]), [['Assigned to you', ['Issue 201', 'Issue 202']], ['Your pull requests', ['Pull 101', 'Pull 102']], ['Review requests', ['Pull 1', 'Pull 2']]]);
  assert.deepEqual(titles(run(inbox(many), { options: { max_items: 2, priority: 'reviews' } }))[0], ['Pull 1', 'Pull 2']);
  assert.deepEqual(list(many, { max_items: 99 }).groups.map(group => group.items.length), [12, 12, 12]);
  assert.equal(run(inbox(many), { options: { group_by: 'none' } }).groups[0].items.length, 40);
  assert.equal(run(inbox(many), { options: { group_by: 'none', max_items: 5 } }).groups[0].items.length, 5);
  // TRMNL OG landscape pairs a long list, two rows to each whole line; a second line under each title leaves fewer lines.
  const rows = options => shown(run(inbox(many), { options: { group_by: 'none', ...options } }), 'full', 0)[0];
  const lines = line => Math.floor(room('full', line, 0));
  assert.equal(rows({}), 2 * lines(1));
  assert.equal(rows({ details: 'none' }), 2 * lines(1));
  assert.equal(rows({ details: 'repo,author' }), 2 * lines(0));
  assert.ok(lines(0) < lines(1));
});

test('the full view pairs rows on a landscape screen only when one column cannot hold them, and spells states out only in one column', async () => {
  const hidden = 'hidden portrait:hidden lg:hidden lg:portrait:hidden';
  // Two rows: one column everywhere. TRMNL OG portrait is too narrow for the state's word.
  const small = run(inbox({ reviews: times(2, index => pull(index)) })).cls;
  assert.equal(small.full.grid, 'grid--cols-1 portrait:grid--cols-1 lg:grid--cols-1 lg:portrait:grid--cols-1');
  assert.equal(small.full.word, 'portrait:hidden lg:flex lg:portrait:flex');
  // Each landscape screen pairs on its own measure, the word goes where rows pair, and portrait never pairs.
  for (const result of [run(await fixture('inbox')), run(await fixture('busy'))]) {
    const cols = [0, 1, 2, 3].map(screen => across(result, 'full', screen));
    assert.equal(result.cls.full.grid, grid(cols));
    assert.deepEqual([cols[1], cols[3]], [1, 1]);
    const prefixes = ['', 'portrait:', 'lg:', 'lg:portrait:'];
    assert.equal(result.cls.full.word, prefixes.map((prefix, screen) => (cols[screen] === 1 && screen !== 1 ? (prefix ? `${prefix}flex` : '') : `${prefix}hidden`)).filter(Boolean).join(' '));
    // A state with no word is as wide as its glyph.
    result.cls.full.chip.split(' ').forEach((name, screen) => assert.equal(name === `${prefixes[screen]}w--auto`, !(cols[screen] === 1 && screen !== 1), `${SCREENS[screen]}: ${name}`));
  }
  // The busy inbox is too long for one column on either device.
  assert.equal(run(await fixture('busy')).cls.full.grid, 'grid--cols-2 portrait:grid--cols-1 lg:grid--cols-2 lg:portrait:grid--cols-1');
  assert.equal(run(await fixture('busy')).cls.full.word, 'hidden portrait:hidden lg:hidden lg:portrait:flex');
  // The change comes exactly where the measured lines run out, and a heading takes its share of them.
  const full = (rows, options = {}) => run(inbox({ reviews: times(rows, index => pull(index)) }), { options });
  // An unprefixed class is the TRMNL OG landscape one; a shown word there needs no class at all.
  const wordless = (result, screen) => result.cls.full.word.split(' ').includes(`${['', 'portrait:', 'lg:', 'lg:portrait:'][screen]}hidden`);
  for (const screen of [0, 2]) {
    const rows = Math.floor(room('full', 1, screen));
    const flat = count => full(count, { group_by: 'none' });
    assert.equal(across(flat(rows), 'full', screen), 1, `${SCREENS[screen]} holds ${rows} rows in one column`);
    assert.ok(!wordless(flat(rows), screen), `${SCREENS[screen]} spells the state out in one column`);
    assert.equal(across(flat(rows + 1), 'full', screen), 2, `${SCREENS[screen]} pairs ${rows + 1} rows`);
    assert.ok(wordless(flat(rows + 1), screen), `${SCREENS[screen]} shows the glyph alone once paired`);
    assert.deepEqual(shown(flat(rows + 1), 'full', screen), [Math.min(40, rows + 1)]);
    assert.equal(across(flat(rows + 1), 'full', screen + 1), 1, 'portrait keeps one column');
  }
  // The other views show the glyph alone.
  for (const result of [run(await fixture('inbox')), run(await fixture('busy'))]) {
    for (const view of ['half_horizontal', 'half_vertical', 'quadrant']) assert.equal(result.cls[view].word, hidden, view);
    for (const view of ['half_vertical', 'quadrant']) assert.equal(result.cls[view].grid, ONE_COLUMN, view);
  }
});

test('lines to spare buy larger type, one device at a time', async () => {
  const result = rows => run(inbox({ reviews: times(rows, index => pull(index)) }));
  // How full a device is on its tighter screen: under 45% buys the largest type, under 65% the middle size.
  const tier = (rows, device) => { const filled = (rows + HEADING[1]) / Math.max(1, Math.min(room('full', 1, device * 2), room('full', 1, device * 2 + 1))); return filled <= 0.45 ? 2 : filled <= 0.65 ? 1 : 0; };
  // The middle size is the framework's default on TRMNL OG, so it has no class there.
  const title = [['title--small', '', 'title--large'], ['lg:title--base', 'lg:title--large', 'lg:title--xlarge']];
  const side = [['label--small', '', 'label--large'], ['lg:label--base', 'lg:label--large', 'lg:label--xlarge']];
  const seen = new Set();
  for (const rows of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const { space, cls } = result(rows);
    const tiers = [tier(rows, 0), tier(rows, 1)];
    assert.deepEqual(space.full, tiers, `${rows} rows`);
    assert.equal(cls.full.title, ['title', ...tiers.map((size, device) => title[device][size])].filter(Boolean).join(' '), `${rows} rows`);
    assert.equal(cls.full.side, tiers.map((size, device) => side[device][size]).filter(Boolean).join(' '), `${rows} rows`);
    tiers.forEach((size, device) => seen.add(`${device}:${size}`));
  }
  assert.deepEqual([...seen].sort(), ['0:0', '0:1', '0:2', '1:0', '1:1', '1:2'], 'every size on both devices was exercised');
  // One row: everything at its largest.
  assert.deepEqual(result(1).cls.full, { title: 'title title--large lg:title--xlarge', side: 'label--large lg:label--xlarge', glyph: 'w--10 h--10 lg:w--12 lg:h--12', inner: 'w--9 h--9 lg:w--11 lg:h--11',
    grid: ONE_COLUMN, line: 'pr--0 portrait:pr--0 lg:pr--0 lg:portrait:pr--0', board: ONE_COLUMN, where: 'w--8 portrait:w--8 lg:w--12 lg:portrait:w--12', chip: 'w--44 portrait:w--auto lg:w--56 lg:portrait:w--56', word: 'portrait:hidden lg:flex lg:portrait:flex' });
  const inboxResult = run(await fixture('inbox'));
  assert.deepEqual(inboxResult.space, { full: [0, 0], half_horizontal: [0, 0], half_vertical: [0, 0], quadrant: [0, 0] });
  assert.deepEqual([inboxResult.cls.full.title, inboxResult.cls.full.side, inboxResult.cls.full.where], ['title title--small lg:title--base', 'label--small lg:label--base', 'w--24 portrait:w--24 lg:w--28 lg:portrait:w--28']);
  assert.deepEqual(Object.keys(inboxResult.cls), ['full', 'half_horizontal', 'half_vertical', 'quadrant']);
  assert.ok(Object.values(inboxResult.cls).every(entry => Object.keys(entry).join() === 'line,board,title,side,glyph,inner,grid,where,chip,word'));
});

test('count figures abbreviate and take the largest size their column allows', async () => {
  const label = count => run(inbox({ issues: { issueCount: count, nodes: [issue(1)] } })).counts[0].count_label;
  assert.deepEqual([0, 999, 1000, 1204, 9999, 10000, 143000, 2500000].map(label), ['1', '999', '1K', '1.2K', '9.9K', '10K', '143K', '2.5M']);
  const few = run(await fixture('inbox'), { options: { layout: 'counts' } });
  // Five figures: the three personal sections, open issues and incoming pull requests, in two rows of up to three (three rows of two in portrait).
  assert.deepEqual(few.counts.map(entry => entry.key), ['assigned', 'mine', 'reviews', 'issues', 'incoming']);
  assert.equal(few.tiles.full.grid, 'grid--cols-3 portrait:grid--cols-2');
  // Two rows on TRMNL OG landscape leave each figure 150 px under its caption, which holds 128 px type but not 170.
  assert.equal(few.tiles.full.value, 'value--xxxlarge portrait:value--mega lg:value--mega lg:portrait:value--mega');
  assert.equal(few.tiles.half_horizontal.grid, 'grid--cols-5 portrait:grid--cols-4');
  assert.equal(few.tiles.quadrant.grid, 'grid--cols-4 portrait:grid--cols-2 lg:landscape:grid--cols-3');
  const busy = run(await fixture('busy'), { options: { layout: 'counts' } });
  assert.equal(busy.tiles.full.grid, 'grid--cols-4 portrait:grid--cols-2');
  assert.equal(busy.tiles.full.value, 'value--xlarge portrait:value--xlarge lg:value--xxlarge lg:portrait:value--xxxlarge');
  // Eight figures across a strip: "1.2K" has to fit an eighth of the width, which on TRMNL OG is under 86 px.
  assert.equal(busy.counts.length, 8);
  assert.equal(busy.tiles.half_horizontal.grid, 'grid--cols-8 portrait:grid--cols-4');
  assert.equal(busy.tiles.half_horizontal.value, 'value--small portrait:value--base lg:value--base lg:portrait:value--large');
  // The figures do not depend on the order of the sections.
  assert.deepEqual(run(await fixture('busy'), { options: { layout: 'counts', priority: 'reviews' } }).tiles, busy.tiles);
  assert.deepEqual(Object.keys(busy.tiles), ['full', 'half_horizontal', 'half_vertical', 'quadrant']);
  // The figures are the same whichever layout is on.
  assert.deepEqual(run(await fixture('busy')).tiles, busy.tiles);
});

test('the layout is the list unless counts are chosen, and headings always carry counts', async () => {
  const data = await fixture('inbox');
  // Installs saved while the layout could have a lead keep working: that value is the list now.
  for (const layout of [undefined, 'list', 'both', 'unknown']) {
    const listed = run(data, { options: { layout } });
    assert.equal(listed.layout, 'list');
    assert.ok(listed.show_list);
    assert.deepEqual(listed.groups.map(group => [group.count_label, group.items.length]), [['3', 3], ['4', 4], ['3', 3], ['2', 2], ['2', 2]]);
    assert.equal(listed.listed, 14);
  }
  const counts = run(data, { options: { layout: 'counts' } });
  assert.deepEqual([counts.layout, counts.show_list, counts.total], ['counts', false, 14]);
});

test('a section that reports a figure but returns nothing to list falls back to the counts', () => {
  const drafts = { assigned: { issueCount: 25, nodes: [pull(1, { node: { isDraft: true } })] } };
  {
    const layout = 'list';
    const result = run(inbox(drafts), { options: { drafts: 'hide', layout } });
    assert.deepEqual([result.status, result.show_list, result.all_clear, result.total], ['ok', false, false, 24], layout);
    assert.deepEqual([result.groups, result.counts.map(entry => entry.count_label)], [[], ['~24']], layout);
    assert.equal(result.layout, layout);
  }
  assert.equal(run(inbox({ reviews: { issueCount: 3, nodes: [null, {}] } })).show_list, false);
  // One row is enough to list.
  assert.equal(run(inbox({ ...drafts, reviews: [pull(2)] }), { options: { drafts: 'hide' } }).show_list, true);
  assert.equal(run(inbox(drafts)).show_list, true);
});

test('nothing waiting is all clear, and a section with partial errors still shows the rest', async () => {
  const clear = run(await fixture('clear'));
  assert.equal(clear.status, 'ok');
  assert.ok(clear.all_clear);
  assert.deepEqual([clear.groups, clear.total], [[], 0]);
  const partial = run({ ...inbox({ reviews: [pull(1)] }), errors: [{ type: 'FORBIDDEN', path: ['mine'], message: 'Resource not accessible by personal access token' }] });
  assert.equal(partial.status, 'ok');
  assert.equal(partial.warning, 'Resource not accessible by personal access token');
  assert.equal(partial.groups[0].items[0].title, 'Pull 1');
});

test('every failure becomes a status the views explain', async () => {
  assert.equal(run(await fixture('error-auth')).status, 'auth');
  assert.equal(run(await fixture('error-rate')).status, 'rate');
  assert.equal(run(await fixture('error-access')).status, 'access');
  assert.equal(run(await fixture('no-token')).status, 'setup');
  assert.equal(run(await fixture('no-sections')).status, 'no_sections');
  assert.equal(run({ message: 'You have exceeded a secondary rate limit.', status: '403' }).status, 'rate');
  assert.deepEqual(run({ errors: [{ message: 'Parse error on "}" (RCURLY) at [1, 20]' }] }), { status: 'error', detail: 'Parse error on "}" (RCURLY) at [1, 20]' });
  for (const junk of [null, 'text', [], { data: [] }, { data: { reviews: null } }, { data: { reviews: { nodes: 'x' } } }]) assert.ok(['setup', 'no_sections'].includes(run({ ...(junk && typeof junk === 'object' && !Array.isArray(junk) ? junk : {}) }).status));
  // Malformed nodes are skipped rather than thrown on.
  const malformed = { reviews: [null, {}, { __typename: 'Discussion' }, { __typename: 'Issue', number: 4 }, issue(5)] };
  assert.deepEqual(titles(list(malformed)), [['Issue 5']]);
});

test('the update time uses the user time zone, then the offset', async () => {
  const data = await fixture('quiet');
  const zoned = input => runInNewContext(`${source}\ntransform(input)`, { input, Date, Intl }, { timeout: 1000 });
  assert.match(zoned({ ...data, trmnl: { user: { time_zone_iana: 'Asia/Tokyo', utc_offset: 0 } } }).updated_at, /^Updated \d\d:\d\d$/);
  assert.equal(run(data, { offset: -18000, intl: false }).updated_at, 'Updated 09:00');
});

test('a search sent as issue and pull request halves comes back as one section, in order', () => {
  const sections = { assigned: [issue(1, { hours: 5 }), issue(2, { hours: 9 })], assigned_prs: { issueCount: 30, nodes: [pull(3, { hours: 1 }), pull(4, { hours: 7 })] } };
  const result = list(sections);
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count]), [['assigned', 32]]);
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Assigned to you', '32']]);
  assert.deepEqual(titles(result), [['Pull 3', 'Issue 1', 'Pull 4', 'Issue 2']]);
  const onlyPulls = run(inbox({ mentions_prs: [pull(8)] }));
  assert.deepEqual(onlyPulls.counts.map(entry => [entry.key, entry.count]), [['mentions', 1]]);
  assert.deepEqual(titles(onlyPulls), [['Pull 8']]);
});

test('a big screen gets larger rows to choose from, each settled once it shows enough', async () => {
  const result = run(await fixture('inbox'));
  for (const view of ['full', 'half_horizontal', 'half_vertical', 'quadrant']) {
    const big = result.fit[view].big;
    assert.ok(big.length >= 2, view);
    // Sizes run largest first, and every arrangement of one size shares a group.
    assert.deepEqual([...new Set(big.map(step => step.g))], [...new Set(big.map(step => step.g))].sort((a, b) => a - b), view);
    for (const step of big) {
      assert.equal(step.enough, ['full', 'half_vertical'].includes(view) ? 10 : 4, view);
      assert.match(step.c.title, /^(value value--x?large|title title--x{1,2}large)$/, view);
      assert.match(step.c.where, /^(hidden|w--\d+ portrait:w--\d+)$/, view);
    }
  }
  // Only the strip sets groups side by side, where the repository gives way.
  for (const view of ['full', 'half_horizontal', 'half_vertical', 'quadrant']) assert.equal(result.fit[view].big.some(step => step.c.board === 'grid--cols-2' && step.c.where === 'hidden'), view === 'half_horizontal', view);
  assert.ok(result.fit.full.big.some(step => step.c.grid === 'grid--cols-2'));
});

test('a row keeps what every section said about it, wherever it is drawn', () => {
  // Assigned to you and waiting for your review: drawn under Assigned, still a review.
  const asked = list({ assigned: [pull(1)], reviews: [pull(1)] });
  assert.deepEqual(asked.groups.map(group => [group.heading, group.items.map(item => item.word)]), [['Assigned to you', ['REVIEW']]]);
  // Your own pull request, assigned to yourself: still waiting on a reviewer.
  const own = list({ assigned: [pull(2, { node: { reviewDecision: 'REVIEW_REQUIRED' } })], mine: [pull(2, { node: { reviewDecision: 'REVIEW_REQUIRED' } })] });
  assert.deepEqual(own.groups[0].items.map(item => item.word), ['WAITING']);
  // Someone else's pull request that needs review is not waiting on a reviewer of yours.
  assert.deepEqual(list({ assigned: [pull(3, { node: { reviewDecision: 'REVIEW_REQUIRED' } })] }).groups[0].items.map(item => item.word), ['OPEN']);
});

test('open issues keep the order GitHub gave them, whoever opened them', () => {
  const sections = { issues: [issue(1, { hours: 0.1 }), issue(2, { hours: 1, node: { author: { login: 'kit' } } }), issue(3, { hours: 5, node: { author: { login: 'dependabot[bot]' } } })] };
  assert.deepEqual(list(sections).groups.map(group => [group.heading, group.count_label, group.items.map(item => [item.title, item.word, item.g, item.level])]),
    [['Open issues', '3', [['Issue 1', 'ISSUE', 9, 0], ['Issue 2', 'ISSUE', 9, 0], ['Issue 3', 'ISSUE', 9, 0]]]]);
});

test('figures worked out from one page of a longer section are marked as a lower bound', () => {
  const kit = { author: { login: 'kit' } };
  const site = { repository: { nameWithOwner: 'acme/site' } };
  const page = times(20, index => pull(index, { hours: index + 1 }));
  // Forty-five review requests, of which GitHub returned the first twenty.
  const sections = { reviews: { issueCount: 45, nodes: page }, mine: [pull(100, { node: { ...kit, ...site } })] };
  const result = run(inbox(sections));
  // Section figures are GitHub's own, so they are exact.
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count, entry.count_label]), [['mine', 1, '1'], ['reviews', 45, '45']]);
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Your pull requests', '1'], ['Review requests', '45']]);
  assert.ok(!result.all_clear && !result.incomplete);
  // A repository's figure is counted from the rows that came back, so it is a lower bound too.
  const byRepo = run(inbox(sections), { options: { group_by: 'repository' } });
  assert.deepEqual(byRepo.groups.map(group => [group.heading, group.count_label]), [['site', '1+'], ['app', '20+']]);
  assert.deepEqual(list(sections, { group_by: 'repository', details: ['repo', 'owner'] }).groups.map(group => [group.heading, group.count_label]), [['acme/site', '1+'], ['acme/app', '20+']]);
  assert.deepEqual(run(inbox(sections), { options: { group_by: 'none' } }).groups.map(group => [group.heading, group.count_label]), [['', '']]);
  // A whole page of everything: the figures are exact.
  const whole = { reviews: page, mine: sections.mine };
  assert.deepEqual(run(inbox(whole), { options: { group_by: 'repository' } }).groups.map(group => [group.heading, group.count_label]), [['site', '1'], ['app', '20']]);
  // Any section that ran past its page makes them a lower bound, even one whose rows are not waiting on you.
  const long = { reviews: [pull(1), pull(2), pull(3)], issues: { issueCount: 1204, nodes: times(20, index => issue(index + 50, { node: kit })) } };
  assert.deepEqual(run(inbox(long), { options: { group_by: 'repository' } }).groups.map(group => group.count_label), ['23+']);
});

test('all clear is only said when every section answered in full and found nothing', async () => {
  const clear = await fixture('clear');
  const empty = { issueCount: 0, nodes: [] };
  const refused = [{ type: 'FORBIDDEN', path: ['mine'], message: 'Resource not accessible by personal access token' }];
  const plain = run(clear);
  assert.deepEqual([plain.status, plain.all_clear, plain.incomplete, plain.warning, plain.total], ['ok', true, false, '', 0]);
  // A section GitHub refused may be holding something: nothing found is not nothing there.
  const failed = run({ ...clear, errors: refused });
  assert.deepEqual([failed.status, failed.all_clear, failed.incomplete, failed.warning, failed.total], ['ok', false, true, 'Resource not accessible by personal access token', 0]);
  assert.deepEqual([failed.groups, failed.show_list], [[], false]);
  const some = run({ ...inbox({ reviews: [pull(1)], mine: empty }), errors: refused });
  assert.deepEqual([some.all_clear, some.incomplete, some.groups[0].items[0].title], [false, true, 'Pull 1']);
  // The failure is carried whatever the layout.
  for (const layout of ['list', 'counts']) assert.deepEqual([run({ ...clear, errors: refused }, { options: { layout } }).all_clear, run({ ...clear, errors: refused }, { options: { layout } }).incomplete], [false, true], layout);
  // Entries that are not errors do not count, and an error without a message still does.
  assert.deepEqual([run({ ...clear, errors: [] }).all_clear, run({ ...clear, errors: [] }).incomplete], [true, false]);
  assert.deepEqual([run({ ...clear, errors: [null, 'x'] }).all_clear, run({ ...clear, errors: [null, 'x'] }).incomplete], [true, false]);
  assert.deepEqual([run({ ...clear, errors: [{}] }).all_clear, run({ ...clear, errors: [{}] }).incomplete, run({ ...clear, errors: [{}] }).warning], [false, true, '']);
  assert.deepEqual([run({ ...clear, errors: 'broken' }).all_clear, run({ ...clear, errors: 'broken' }).incomplete], [true, false]);
  // "Needing action" looked at one page of forty pull requests and kept none: its figure is 0+, which is not all clear.
  const waiting = { mine: { issueCount: 40, nodes: times(20, index => pull(index)) }, reviews: empty };
  const filtered = run(inbox(waiting), { options: { mine: 'attention' } });
  assert.deepEqual(filtered.counts.map(entry => [entry.key, entry.count, entry.count_label]), [['mine', 0, '0+'], ['reviews', 0, '0']]);
  assert.deepEqual([filtered.all_clear, filtered.incomplete, filtered.total, filtered.show_list], [false, false, 0, false]);
  // The same filter over a whole section that kept none is all clear.
  const settled = run(inbox({ mine: times(20, index => pull(index)), reviews: empty }), { options: { mine: 'attention' } });
  assert.deepEqual([settled.counts[0].count_label, settled.all_clear, settled.incomplete], ['0', true, false]);
  // Anything counted is not all clear, listed or not.
  assert.equal(run(inbox({ reviews: { issueCount: 3, nodes: [] } })).all_clear, false);
  assert.equal(run(await fixture('quiet')).all_clear, false);
  assert.equal(run(await fixture('quiet')).incomplete, false);
});

test('the two halves of a custom search are put back in the order the search itself asks for', () => {
  // Issues and pull requests arrive apart; between them every order differs.
  const halves = {
    custom_1: [issue(1, { hours: 5, opened: 300, node: { comments: { totalCount: 9 } } }), issue(2, { hours: 9, opened: 20, node: { comments: { totalCount: 7 } } })],
    custom_1_prs: [pull(3, { hours: 1, opened: 100, node: { comments: { totalCount: 4 } } }), pull(4, { hours: 7, opened: 900, node: { comments: { totalCount: 0 } } })],
  };
  const order = (custom_1_query, options = {}) => titles(list(halves, { custom_1_query, ...options }))[0];
  const updated = ['Pull 3', 'Issue 1', 'Pull 4', 'Issue 2'];
  const newest = ['Issue 2', 'Pull 3', 'Issue 1', 'Pull 4'];
  const oldest = ['Pull 4', 'Issue 1', 'Pull 3', 'Issue 2'];
  const discussed = ['Issue 1', 'Issue 2', 'Pull 3', 'Pull 4'];
  // Its own order, wherever it is written in the search and whatever the Order setting says.
  assert.deepEqual(order('label:bug sort:created-asc'), oldest);
  assert.deepEqual(order('sort:created-desc label:bug'), newest);
  assert.deepEqual(order('label:bug sort:comments-desc is:open'), discussed);
  assert.deepEqual(order('label:bug sort:updated-desc', { sort: 'created-asc' }), updated);
  assert.deepEqual(order('label:bug  sort:created-asc', { sort: 'comments-desc' }), oldest);
  // Naming no order, or one the transform cannot sort by, leaves the Order setting to decide.
  assert.deepEqual(order('label:bug'), updated);
  assert.deepEqual(order(undefined), updated);
  assert.deepEqual(order('label:bug', { sort: 'created-asc' }), oldest);
  assert.deepEqual(order('label:bug', { sort: 'created-desc' }), newest);
  assert.deepEqual(order('label:bug sort:reactions-desc'), updated);
  assert.deepEqual(order('label:bug sort:reactions-desc', { sort: 'created-asc' }), oldest);
  assert.deepEqual(order('label:bug sort:interactions', { sort: 'comments-desc' }), discussed);
  // A word that only contains an order is not one.
  assert.deepEqual(order('label:"sort:created-asc-ish"'), updated);
  assert.deepEqual(order('in:title resort:created-asc'), updated);
  // The other custom search's order is not borrowed, and each search keeps its own.
  assert.deepEqual(order('label:bug', { custom_2_query: 'label:x sort:created-asc' }), updated);
  const two = list({ ...halves, custom_2: [issue(11, { opened: 10 })], custom_2_prs: [pull(12, { opened: 99 })] }, { custom_1_query: 'label:bug sort:created-asc', custom_2_query: 'label:x sort:created-desc' });
  assert.deepEqual(titles(two), [oldest, ['Issue 11', 'Pull 12']]);
  // The section is one section with one figure, and no row is lost or repeated.
  const result = list(halves, { custom_1_query: 'label:bug sort:created-asc', custom_1_title: 'Bugs' });
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.label, entry.count, entry.count_label]), [['custom_1', 'Bugs', 4, '4']]);
  assert.deepEqual([result.total, result.listed, result.groups.length], [4, 4, 1]);
  // A search GitHub answered whole (it named issues or pull requests) is left in the order GitHub gave.
  const typed = { custom_1: [issue(2, { hours: 9, opened: 20 }), issue(1, { hours: 5, opened: 300 })] };
  assert.deepEqual(titles(list(typed, { custom_1_query: 'is:issue label:bug sort:created-desc' })), [['Issue 2', 'Issue 1']]);
  assert.deepEqual(titles(list(typed, { custom_1_query: 'is:issue label:bug sort:reactions-desc' })), [['Issue 2', 'Issue 1']]);
  // The built-in halves follow the Order setting.
  const assigned = { assigned: halves.custom_1, assigned_prs: halves.custom_1_prs };
  assert.deepEqual(titles(list(assigned)), [updated]);
  assert.deepEqual(titles(list(assigned, { sort: 'created-asc' })), [oldest]);
  assert.deepEqual(titles(list(assigned, { sort: 'comments-desc' })), [discussed]);
});

test('sections are drawn in the order asked for, by key, usual name or own title, and the rest keep their places', () => {
  const sections = { reviews: [pull(1)], mine: [pull(2)], assigned: [issue(3)], issues: [issue(5)], incoming: [pull(6)], custom_1: [issue(7)], custom_3: [issue(9)] };
  const keys = options => list(sections, options).counts.map(entry => entry.key);
  assert.deepEqual(keys({}), ['assigned', 'mine', 'reviews', 'issues', 'incoming', 'custom_1', 'custom_3']);
  assert.deepEqual(keys({ section_order: 'incoming, Your Pull-Requests; custom 3' }), ['incoming', 'mine', 'custom_3', 'assigned', 'reviews', 'issues', 'custom_1']);
  assert.deepEqual(keys({ section_order: 'Help wanted, backlog, nonsense, backlog', custom_1_title: 'Help wanted', issues_title: 'Backlog' }), ['custom_1', 'issues', 'assigned', 'mine', 'reviews', 'incoming', 'custom_3']);
  // Groups follow the same order.
  assert.deepEqual(list(sections, { section_order: 'reviews, issues' }).groups.map(group => group.heading).slice(0, 3), ['Review requests', 'Open issues', 'Assigned to you']);
});

test('the order sections are drawn in does not change where an item is listed', () => {
  const both = issue(3);
  const sections = { assigned: [both], issues: [both, issue(5, { hours: 2 })] };
  const moved = run(inbox(sections), { options: { section_order: 'issues, assigned' } });
  assert.deepEqual(moved.counts.map(entry => entry.key), ['issues', 'assigned']);
  // The issue found by both stays under Assigned, which is where the usual order puts it.
  assert.deepEqual(list(sections, { section_order: 'issues, assigned' }).groups.map(group => [group.heading, group.items.map(item => item.title)]), [['Open issues', ['Issue 5']], ['Assigned to you', ['Issue 3']]]);
});

test('a built-in section takes the title it is given and keeps its short tag', () => {
  const sections = { reviews: [pull(1)], assigned: [issue(3)], custom_4: [issue(8)] };
  const result = list(sections, { reviews_title: 'To review 🌱', custom_4_title: 'Blockers', group_by: 'none' });
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.label, entry.title]), [['assigned', 'Assigned', 'Assigned to you'], ['reviews', 'To review', 'To review'], ['custom_4', 'Blockers', 'Blockers']]);
  const grouped = list(sections, { reviews_title: 'To review' });
  assert.deepEqual(grouped.groups.map(group => group.heading), ['Assigned to you', 'To review', 'Custom search 4']);
});

test('a custom section named in the section order keeps the items a built-in one also found', () => {
  const both = issue(3);
  const sections = { assigned: [both, issue(4)], custom_1: [both] };
  const headings = options => list(sections, { custom_1_title: 'Blockers', ...options }).groups.map(group => [group.heading, group.items.length]);
  assert.deepEqual(headings({}), [['Assigned to you', 2]]);
  assert.deepEqual(headings({ section_order: 'blockers' }), [['Blockers', 1], ['Assigned to you', 1]]);
});

test('section order understands the names the form uses, and your own titles before the usual ones', () => {
  const sections = { reviews: [pull(1)], assigned: [issue(3)], custom_1: [issue(7)], custom_2: [issue(8)] };
  const first = (section_order, options = {}) => list(sections, { section_order, ...options }).counts[0].key;
  assert.equal(first('Second custom section'), 'custom_2');
  assert.equal(first('custom1'), 'custom_1');
  assert.equal(first('Reviews', { custom_2_title: 'Reviews' }), 'custom_2');
  const long = 'Release blockers for the next big version of everything';
  assert.equal(first(long, { custom_2_title: long }), 'custom_2');
});
