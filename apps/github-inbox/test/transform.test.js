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
// The board without a lead: every item stays in its group.
const list = (sections, options = {}) => run(inbox(sections), { options: { layout: 'list', ...options } });
const times = (length, make) => Array.from({ length }, (unused, index) => make(index + 1));
// The measured figures the transform shares rows by, read from the source so
// that the invariants below survive a new measurement.
// A screen's room is its measured lines less the sliver the transform holds back.
const measured = JSON.parse(JSON.stringify(runInNewContext(`${source}\n({ CAPACITY, HEADING, QUEUE_LIMIT, MARGIN, LEAD_TITLE, LEAD_MIDDLE, LEAD_BRIEF, LEAD_DETAIL })`)));
const { HEADING, QUEUE_LIMIT, LEAD_TITLE, LEAD_MIDDLE, LEAD_BRIEF, LEAD_DETAIL } = measured;
const room = (view, mode, line, screen) => measured.CAPACITY[view][mode][line][screen] - measured.MARGIN;

test('the default screen leads with the most pressing item and lists the rest with state, repository and age', async () => {
  const result = run(await fixture('inbox'), { offset: 7200 });
  assert.equal(result.status, 'ok');
  assert.equal(result.login, 'marlowe');
  assert.equal(result.updated_at, 'Updated 16:00');
  // What is assigned comes first by default, then your pull requests, then review requests; the open issues and other people's pull requests follow.
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.count_label]), [['Assigned', '3'], ['Your PRs', '4'], ['Reviews', '3'], ['Issues', '2'], ['Incoming', '2']]);
  // Three things are assigned; the one touched most recently leads, and someone else opened it.
  assert.deepEqual(result.next, { kind: 'issue', tone: 'blue', action: 'Assigned', needs_you: true, title: 'Bookings made at midnight UTC land on the wrong day', middle: 'Bookings made at midnight UTC land on the wrong day', brief: 'Bookings made at midnight UTC land on the...', reason: 'Opened by ines-r',
    where: 'northwind/harbor-api #1198', where_short: 'harbor-api #1198', open: '3h', since: 'Updated', since_text: '3h ago', notes: ['9 comments', 'bug', 'priority'], detail: 'Opened by ines-r · 9 comments · bug · priority', size: 1 });
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Assigned to you', '3'], ['Your pull requests', '4'], ['Review requests', '3'], ['Open issues', '2'], ['Incoming pull requests', '2']]);
  assert.deepEqual(result.groups[0].items.map(item => [item.g, item.level, item.word, item.title]), [[9, 0, 'ISSUE', 'Search ignores words with apostrophes'], [8, 0, 'OPEN', 'Document the tile cache settings']]);
  assert.deepEqual(result.groups[1].items.map(item => [item.word, item.where, item.age]), [['CHANGES', 'harbor-api', '1h'], ['APPROVED', 'fieldnotes', '5h'], ['RUNNING', 'atlas', '1d'], ['DRAFT', 'design-tokens', '2d']]);
  // A request for your review is drawn as one, whatever state the pull request is in: the second has failing checks.
  assert.deepEqual(result.groups[2].items.map(item => [item.g, item.level, item.word, item.title]), [[4, 1, 'REVIEW', 'Cache tile lookups behind a read-through layer'], [4, 1, 'REVIEW', 'Return 409 when a booking overlaps an existing hold'], [4, 1, 'REVIEW', 'Bump the map renderer to 4.2 and drop the WebGL1 fallback']]);
  assert.deepEqual(result.groups[3].items.map(item => [item.g, item.level, item.word, item.where, item.age, item.title]), [[9, 0, 'ISSUE', 'fieldnotes', '6h', 'Export loses the tags on archived notes'], [9, 0, 'ISSUE', 'fieldnotes', '3d', 'Write the import guide']]);
  assert.deepEqual(result.groups[4].items.map(item => [item.g, item.level, item.word, item.where, item.age, item.title]), [[8, 0, 'OPEN', 'fieldnotes', '4h', 'Sort the tag list alphabetically'], [8, 0, 'OPEN', 'fieldnotes', '1d', 'Bump the Markdown parser to 3.1']]);
  // The default details leave no second line: the repository has its own column.
  assert.ok(result.groups.every(group => group.items.every(item => item.meta === '' && item.line === item.where)));
  // Everything but your pull request with checks running, your draft and the issue you opened yourself is waiting on you.
  assert.deepEqual([result.total, result.listed, result.needs_you, result.needs_label], [14, 13, 11, '10 more need you']);
  assert.ok(result.show_list && !result.all_clear && !result.solo && !result.incomplete);
});

test('with review requests first the same inbox leads with the most recently updated request from a person', async () => {
  const result = run(await fixture('inbox'), { options: { priority: 'reviews' } });
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.count_label]), [['Reviews', '3'], ['Your PRs', '4'], ['Assigned', '3'], ['Issues', '2'], ['Incoming', '2']]);
  // Two people are waiting for a review; the request updated two hours ago leads the one updated seven hours ago.
  assert.deepEqual(result.next, { kind: 'pr', tone: 'yellow', action: 'Review', needs_you: true, title: 'Cache tile lookups behind a read-through layer', middle: 'Cache tile lookups behind a read-through layer', brief: 'Cache tile lookups behind a read-through...', reason: 'priya-n is waiting for your review',
    where: 'northwind/atlas #482', where_short: 'atlas #482', open: '2h', since: 'Updated', since_text: '2h ago', notes: ['3 comments', 'performance'], detail: 'priya-n is waiting for your review · 3 comments · performance', size: 1 });
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Review requests', '3'], ['Your pull requests', '4'], ['Assigned to you', '3'], ['Open issues', '2'], ['Incoming pull requests', '2']]);
  assert.deepEqual(result.groups[0].items.map(item => [item.word, item.title]), [['REVIEW', 'Return 409 when a booking overlaps an existing hold'], ['REVIEW', 'Bump the map renderer to 4.2 and drop the WebGL1 fallback']]);
  assert.deepEqual(result.groups[2].items.map(item => [item.g, item.level, item.word]), [[9, 0, 'ISSUE'], [9, 0, 'ISSUE'], [8, 0, 'OPEN']]);
  assert.deepEqual(result.queue.map(row => row.title), [
    'Return 409 when a booking overlaps an existing hold', 'Paginate the availability endpoint', 'Export a week of notes as one Markdown file',
    'Bookings made at midnight UTC land on the wrong day', 'Search ignores words with apostrophes', 'Document the tile cache settings',
    'Sort the tag list alphabetically', 'Export loses the tags on archived notes', 'Bump the map renderer to 4.2 and drop the WebGL1 fallback', 'Bump the Markdown parser to 3.1',
    'Replace the hand-rolled debounce in the search box', 'Add the high-contrast palette', 'Write the import guide']);
  assert.deepEqual([result.total, result.listed, result.needs_you, result.needs_label], [14, 13, 11, '10 more need you']);
  // With your pull requests first, the one with changes requested (updated an hour ago) leads the approved one.
  const mine = run(await fixture('inbox'), { options: { priority: 'mine' } });
  assert.deepEqual(mine.counts.map(entry => entry.label), ['Your PRs', 'Assigned', 'Reviews', 'Issues', 'Incoming']);
  assert.deepEqual([mine.next.title, mine.next.action, mine.next.reason], ['Paginate the availability endpoint', 'Make changes', 'A reviewer asked for changes on your pull request']);
  assert.deepEqual(mine.queue.slice(0, 6).map(row => row.title), ['Export a week of notes as one Markdown file', 'Bookings made at midnight UTC land on the wrong day', 'Search ignores words with apostrophes', 'Document the tile cache settings',
    'Cache tile lookups behind a read-through layer', 'Return 409 when a booking overlaps an existing hold']);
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
  // The queue is in priority order: the issue is assigned work, and both pull requests are yours and only in review.
  assert.deepEqual(listed.queue.map(row => row.title), ['Issue 3', 'Pull 2', 'Pull 1']);
  // With your pull requests first it is listed with them instead.
  const yours = list(sections, { priority: 'mine' });
  assert.deepEqual(yours.counts.map(entry => [entry.key, entry.count]), [['mine', 2], ['assigned', 2]]);
  assert.deepEqual(titles(yours), [['Pull 1', 'Pull 2'], ['Issue 3']]);
  // With a lead, the queue holds the repeated item once too.
  const result = run(inbox(sections));
  assert.equal(result.next.title, 'Issue 3');
  assert.deepEqual(result.queue.map(row => row.title), ['Pull 2', 'Pull 1']);
  assert.deepEqual(titles(result), [['Pull 2'], ['Pull 1']]);
  assert.deepEqual(result.counts.map(entry => entry.count), [2, 2]);
  assert.deepEqual([result.total, result.listed, result.needs_you], [4, 2, 1]);
});

test('an item found by several sections takes the most pressing reading among them, and your own pull request keeps its own', () => {
  const lead = (sections, options = {}) => { const result = run(inbox(sections), { options }); return [result.next.title, result.next.action, result.next.reason, result.next.needs_you, result.needs_you]; };
  const kit = { author: { login: 'kit' } };
  const stuck = { ...kit, reviewDecision: 'CHANGES_REQUESTED' };
  const change = 'A reviewer asked for changes on your pull request';
  const waiting = 'Your pull request is waiting on a reviewer';
  // A request for your review on a pull request in a project you watch is a review request, not just incoming.
  assert.deepEqual(lead({ reviews: [pull(1)], incoming: [pull(1), pull(2, { hours: 0.5 })] }), ['Pull 1', 'Review', 'sam is waiting for your review', true, 2]);
  // Someone else's pull request that is assigned to you and mentions you is assigned work first.
  assert.deepEqual(lead({ mentions: [pull(1)], assigned: [pull(1)] }), ['Pull 1', 'Assigned', 'Opened by sam', true, 1]);
  assert.deepEqual(lead({ mentions: [pull(1)], incoming: [pull(1)] }), ['Pull 1', 'Reply', 'You were mentioned', true, 1]);
  // Your own pull request that is merely in review stays where it was, even assigned to yourself: there is nothing for you to do.
  const selfAssigned = { mine: [pull(1, { node: kit }), pull(3, { node: kit })], assigned: [pull(1, { node: kit })], reviews: [pull(4, { hours: 900 })] };
  assert.deepEqual(lead(selfAssigned), ['Pull 4', 'Review', 'sam is waiting for your review', true, 1]);
  // It is drawn in the first section that lists it, and ranked with your other pull request that is in review.
  assert.deepEqual(list(selfAssigned).groups.map(group => [group.heading, group.items.map(item => item.title)]), [['Assigned to you', ['Pull 1']], ['Your pull requests', ['Pull 3']], ['Review requests', ['Pull 4']]]);
  assert.deepEqual(list(selfAssigned).queue.map(row => row.title), ['Pull 4', 'Pull 1', 'Pull 3']);
  assert.deepEqual(lead({ mine: [pull(1, { node: kit })], assigned: [pull(1, { node: kit })] }), ['Pull 1', 'In review', waiting, false, 0]);
  for (const priority of ['assigned', 'reviews', 'mine']) assert.deepEqual(lead(selfAssigned, { priority }).slice(0, 2), ['Pull 4', 'Review'], priority);
  // The same goes for a draft and for running checks.
  for (const [node, action] of [[{ isDraft: true }, 'Draft'], [{ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] } }, 'Checks running'], [{ reviewDecision: 'REVIEW_REQUIRED' }, 'In review']]) {
    const own = pull(1, { node: { ...kit, ...node } });
    const result = run(inbox({ mine: [own], assigned: [own], reviews: [pull(4, { hours: 900 })] }));
    assert.deepEqual([result.next.title, result.needs_you, result.queue.map(row => row.title)], ['Pull 4', 1, ['Pull 1']], action);
    assert.deepEqual(lead({ mine: [own], assigned: [own] }).slice(0, 2).concat(lead({ mine: [own], assigned: [own] }).slice(3)), ['Pull 1', action, false, 0], action);
  }
  // A mention on your own pull request is still a question for you, even while it waits on a reviewer.
  assert.deepEqual(lead({ mine: [pull(1, { hours: 9, node: kit })], mentions: [pull(1, { hours: 9, node: kit }), issue(2, { hours: 50 })] }), ['Pull 1', 'Reply', 'You were mentioned', true, 2]);
  assert.equal(list({ mine: [pull(1, { node: kit })] }).needs_you, 0);
  // Stuck, it keeps the wording of your pull request and takes the best place any section gives it:
  // assigned first, the one that is also assigned outranks one that is only stuck, however stale.
  const both = { assigned: [pull(1, { hours: 9, node: stuck })], mine: [pull(2, { hours: 1, node: stuck }), pull(1, { hours: 9, node: stuck })] };
  assert.deepEqual(lead(both), ['Pull 1', 'Make changes', change, true, 2]);
  assert.deepEqual(titles(list(both)), [['Pull 1'], ['Pull 2']]);
  assert.deepEqual(list(both).queue.map(row => row.title), ['Pull 1', 'Pull 2']);
  // Review requests first, assigned work comes last of the three, so both rank as your stuck pull requests, by recency.
  assert.deepEqual(lead(both, { priority: 'reviews' }), ['Pull 2', 'Make changes', change, true, 2]);
  // Yours first, the same pull request is drawn with yours and ranked by recency with the other stuck one.
  assert.deepEqual(lead(both, { priority: 'mine' }), ['Pull 2', 'Make changes', change, true, 2]);
  const yours = list(both, { priority: 'mine' });
  assert.deepEqual([titles(yours), yours.queue.map(row => row.title)], [[['Pull 2', 'Pull 1']], ['Pull 2', 'Pull 1']]);
  // Every stuck or approved state climbs the same way, and keeps its own words.
  const states = [[{ reviewDecision: 'CHANGES_REQUESTED' }, 'Make changes'], [{ commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } }, 'Fix checks'], [{ mergeable: 'CONFLICTING' }, 'Fix conflicts'], [{ reviewDecision: 'APPROVED' }, 'Merge']];
  for (const [node, action] of states) {
    const own = pull(1, { hours: 900, node: { ...kit, ...node } });
    // Alone it ranks behind an assigned issue; assigned as well, it ranks with it, and the issue is the more recent.
    const sections = assignedToo => ({ mine: [own], assigned: [...(assignedToo ? [own] : []), issue(2, { hours: 800 })], reviews: [pull(3, { hours: 0.1 })] });
    assert.deepEqual(run(inbox(sections(false))).queue.map(row => row.title), ['Pull 1', 'Pull 3'], action);
    const result = run(inbox(sections(true)));
    assert.deepEqual([result.next.title, result.queue.map(row => row.title), result.needs_you], ['Issue 2', ['Pull 1', 'Pull 3'], 3], action);
    // Review requests first, being assigned would put it last; it keeps the better place its own state gives it.
    const asked = run(inbox(sections(true)), { options: { priority: 'reviews' } });
    assert.deepEqual([asked.next.title, asked.queue.map(row => row.title)], ['Pull 3', ['Pull 1', 'Issue 2']], action);
    assert.deepEqual(lead({ mine: [own], assigned: [own] }).slice(0, 2), ['Pull 1', action], action);
    // A mention on it does not change what there is to do.
    assert.deepEqual(lead({ mine: [own], mentions: [own, issue(2, { hours: 0.1 })] }).slice(0, 2), ['Pull 1', action], action);
  }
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
  // A request found by another section too is still a request, wherever it is drawn and in the queue as well.
  const failing = pull(1, { node: checks('FAILURE') });
  for (const other of ['assigned', 'mentions', 'incoming']) {
    const result = list({ [other]: [failing], reviews: [failing] });
    assert.deepEqual(result.groups.flatMap(group => group.items.map(item => [item.word, item.g, item.level])), [['REVIEW', 4, 1]], other);
    assert.deepEqual(result.queue.map(row => [row.word, row.g, row.level]), [['REVIEW', 4, 1]], other);
    const draft = pull(1, { node: { isDraft: true, ...checks('FAILURE') } });
    assert.deepEqual(list({ [other]: [draft], reviews: [draft] }).groups.flatMap(group => group.items.map(item => item.word)), ['DRAFT'], other);
  }
  // The lead still names the trouble beside the request.
  assert.deepEqual(run(inbox({ reviews: [failing] })).next.notes, ['Checks failing']);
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
  // Everything left needs the reader, so all of it counts and one of it leads.
  assert.deepEqual([result.next.title, result.needs_you], ['Pull 1', 3]);
  assert.deepEqual(titles(result), [['Pull 3', 'Pull 5']]);
});

test('hidden drafts leave mixed sections and their counts', () => {
  const result = list({ assigned: { issueCount: 9, nodes: [pull(1, { node: { isDraft: true } }), issue(2), pull(3)] } }, { drafts: 'hide' });
  assert.deepEqual(titles(result), [['Issue 2', 'Pull 3']]);
  assert.equal(result.counts[0].count, 8);
  assert.deepEqual(result.queue.map(row => row.title), ['Issue 2', 'Pull 3']);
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
  // The lead is left out of a merged board as well.
  const led = run(inbox(sections), { options: { group_by: 'none' } });
  assert.equal(led.next.title, 'Issue 3');
  assert.deepEqual(titles(led), [['Pull 2', 'Pull 1']]);
  // A repository's figure counts the lead too, as a section's does; a repository holding only the lead has no group.
  assert.deepEqual(run(inbox(sections), { options: { group_by: 'repository' } }).groups.map(group => [group.heading, group.count_label, group.items.map(item => item.title)]), [['site', '1', ['Pull 2']], ['app', '2', ['Pull 1']]]);
  const alone = run(inbox({ reviews: [pull(1, { node: { repository: { nameWithOwner: 'acme/solo' } } })], mine: [pull(2), pull(3)] }), { options: { group_by: 'repository' } });
  assert.deepEqual([alone.next.where, alone.groups.map(group => [group.heading, group.count_label])], ['acme/solo #1', [['app', '2']]]);
});

test('ages are short and follow the sort field', () => {
  const at = (hours, options) => list({ reviews: [pull(1, { hours, opened: 24 * 400 })] }, options).groups[0].items[0].age;
  assert.deepEqual([0, 0.5, 3, 47, 24 * 13, 24 * 20, 24 * 90].map(hours => at(hours)), ['now', '30m', '3h', '1d', '13d', '2w', '3mo']);
  assert.equal(at(3, { sort: 'created-desc' }), '1y');
  assert.equal(at(3, { sort: 'created-asc' }), '1y');
  assert.equal(at(3, { sort: 'comments-desc' }), '3h');
  assert.equal(at(3, { details: ['repo'] }), '');
  // The lead's figure follows the sort field like the rows: time since the last update, or since it was opened.
  const result = run(inbox({ reviews: [pull(1, { hours: 3, opened: 24 * 400 }), pull(2, { hours: 5, opened: 24 * 20 })] }));
  assert.deepEqual([result.next.title, result.next.open], ['Pull 1', '3h']);
  assert.deepEqual([result.next.since, result.next.since_text], ['Updated', '3h ago']);
  const opened = run(inbox({ reviews: [pull(1, { hours: 3, opened: 24 * 400 })] }), { options: { sort: 'created-desc' } }).next;
  assert.deepEqual([opened.open, opened.since, opened.since_text], ['1y', 'Open', 'open 1y']);
  assert.equal(run(inbox({ reviews: [pull(1, { hours: 0 })] })).next.since_text, 'just now');
  assert.deepEqual(result.queue.map(row => row.age), ['5h']);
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
  assert.deepEqual(list(sections).queue.map(row => row.fresh), [true, true, true, false]);
  assert.deepEqual(list(sections, { highlight: 'off' }).queue.map(row => row.fresh), [false, false, false, false]);
  // The lead carries no mark of its own, and the rows behind it keep theirs.
  assert.deepEqual(run(inbox(sections)).queue.map(row => row.fresh), [true, true, false]);
});

test('custom sections take their titles from settings and titles lose emoji', () => {
  const sections = { custom_1: [issue(1, { node: { title: '🚀  Ship   it ✨' } })], custom_2: [issue(2)] };
  const options = { custom_1_title: 'Good first issues 🌱' };
  const result = list(sections, options);
  assert.deepEqual(result.counts.map(entry => [entry.label, entry.title]), [['Good first issues', 'Good first issues'], ['Custom 2', 'Custom search 2']]);
  assert.deepEqual(result.groups.map(group => group.heading), ['Good first issues', 'Custom search 2']);
  assert.equal(result.groups[0].items[0].title, 'Ship it');
  // A custom search is not waiting on the reader; as the lead it is introduced by its section's name.
  const lead = run(inbox(sections), { options }).next;
  assert.deepEqual([lead.title, lead.action, lead.reason, lead.needs_you], ['Ship it', 'Good first issues', 'Issue opened by sam', false]);
});

test('the lead is chosen by what matters most: assigned work, then your stuck or approved pull requests, then people waiting for a review', () => {
  const next = (sections, options = {}) => run(inbox(sections), { options }).next.title;
  const lead = sections => next(sections);
  const bot = { author: { login: 'dependabot[bot]' } };
  // The fixtures are signed in as kit.
  const own = { author: { login: 'kit' } };
  const stuck = { reviewDecision: 'CHANGES_REQUESTED' };
  const approved = { reviewDecision: 'APPROVED' };
  const failing = { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } };
  // By default what is assigned beats your stuck pull request, which beats a person's review request, however recently each was touched.
  const three = { reviews: [pull(1, { hours: 0.1 })], mine: [pull(2, { hours: 5, node: stuck })], assigned: [issue(3, { hours: 900 })] };
  assert.equal(lead(three), 'Issue 3');
  assert.deepEqual(run(inbox(three)).queue.map(row => row.title), ['Pull 2', 'Pull 1']);
  assert.equal(lead({ reviews: [pull(1, { hours: 0.1 })], mine: [pull(2, { hours: 900, node: stuck })] }), 'Pull 2');
  // Review requests first: the request, then your pull request, then what is assigned.
  assert.equal(next(three, { priority: 'reviews' }), 'Pull 1');
  assert.deepEqual(run(inbox(three), { options: { priority: 'reviews' } }).queue.map(row => row.title), ['Pull 2', 'Issue 3']);
  assert.equal(next({ reviews: [pull(1, { hours: 900 })], mine: [pull(2, { hours: 0.1, node: stuck })] }, { priority: 'reviews' }), 'Pull 1');
  // Your pull requests first: yours, then what is assigned, then the request.
  assert.equal(next(three, { priority: 'mine' }), 'Pull 2');
  assert.deepEqual(run(inbox(three), { options: { priority: 'mine' } }).queue.map(row => row.title), ['Issue 3', 'Pull 1']);
  // A value that is not offered is the default.
  assert.equal(next(three, { priority: 'unknown' }), 'Issue 3');
  // Changes requested, failing checks, conflicts and an approval are one tier: the most recently updated of them leads.
  const yours = hours => ({ mine: [pull(1, { hours: hours[0], node: approved }), pull(2, { hours: hours[1], node: { mergeable: 'CONFLICTING' } }), pull(3, { hours: hours[2], node: failing }), pull(4, { hours: hours[3], node: stuck })] });
  assert.deepEqual(run(inbox(yours([1, 2, 3, 4]))).queue.map(row => row.title), ['Pull 2', 'Pull 3', 'Pull 4']);
  assert.equal(lead(yours([1, 2, 3, 4])), 'Pull 1');
  assert.equal(lead(yours([4, 3, 2, 1])), 'Pull 4');
  assert.equal(lead(yours([4, 1, 2, 3])), 'Pull 2');
  // Your pull request that is only in review, running checks or a draft waits behind everything that needs you.
  for (const node of [{}, { reviewDecision: 'REVIEW_REQUIRED' }, { isDraft: true }, { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] } }]) {
    for (const priority of ['assigned', 'reviews', 'mine']) assert.equal(next({ mine: [pull(1, { hours: 0.1, node })], reviews: [pull(2, { hours: 900, node: bot })] }, { priority }), 'Pull 2', `${JSON.stringify(node)} ${priority}`);
  }
  // A bot's review request and a draft rank below assigned items, mentions and incoming pull requests, whichever comes first.
  for (const priority of ['assigned', 'reviews', 'mine']) {
    const first = sections => next(sections, { priority });
    assert.equal(first({ reviews: [pull(1, { hours: 0.1, node: bot }), pull(2, { hours: 0.2, node: { isDraft: true } })], assigned: [issue(3, { hours: 900 })] }), 'Issue 3', priority);
    assert.equal(first({ reviews: [pull(1, { hours: 0.1, node: bot })], mentions: [issue(3, { hours: 900 })] }), 'Issue 3', priority);
    assert.equal(first({ reviews: [pull(1, { hours: 0.1, node: { isDraft: true } })], incoming: [pull(3, { hours: 900 })] }), 'Pull 3', priority);
    // A mention comes after all three personal kinds and before an incoming pull request.
    assert.equal(first({ mentions: [issue(1, { hours: 0.1 })], reviews: [pull(2, { hours: 900 })] }), 'Pull 2', priority);
    assert.equal(first({ mentions: [issue(1, { hours: 0.1 })], mine: [pull(2, { hours: 900, node: approved })] }), 'Pull 2', priority);
    assert.equal(first({ mentions: [issue(1, { hours: 0.1 })], assigned: [issue(2, { hours: 900 })] }), 'Issue 2', priority);
    assert.equal(first({ mentions: [issue(1, { hours: 900 })], incoming: [pull(2, { hours: 0.1 })] }), 'Issue 1', priority);
  }
  // GitHub's GraphQL names a bot by its type, not by a suffix on its login.
  const typed = type => ({ author: { __typename: type, login: 'dependabot' } });
  assert.equal(lead({ reviews: [pull(1, { hours: 0.1, node: typed('Bot') })], mentions: [issue(3, { hours: 900 })] }), 'Issue 3');
  assert.equal(lead({ reviews: [pull(1, { hours: 0.1, node: typed('User') })], mentions: [issue(3, { hours: 900 })] }), 'Pull 1');
  assert.equal(run(inbox({ reviews: [pull(1, { node: typed('Bot') })] })).next.reason, 'Opened by dependabot');
  assert.equal(run(inbox({ reviews: [pull(1, { node: typed('User') })] })).next.reason, 'dependabot is waiting for your review');
  // They still come before anything that is not waiting on you.
  assert.equal(lead({ reviews: [pull(1, { hours: 900, node: bot })], mine: [pull(2, { hours: 0.1 })], issues: [issue(3, { hours: 0.1, node: own })] }), 'Pull 1');
  assert.equal(lead({ reviews: [pull(1, { hours: 900, node: { isDraft: true } })], mine: [pull(2, { hours: 0.1 })] }), 'Pull 1');
  // Within a tier the most recently updated item leads, however long it has been open, unless the Order setting says otherwise.
  const waiting = { reviews: [pull(1, { opened: 5, hours: 4, node: { comments: { totalCount: 2 } } }), pull(2, { opened: 90, hours: 1 }), pull(3, { opened: 30, hours: 2, node: { comments: { totalCount: 7 } } })] };
  const order = sort => { const result = run(inbox(waiting), { options: { sort } }); return [result.next.title, ...result.queue.map(row => row.title)]; };
  assert.deepEqual(order(undefined), ['Pull 2', 'Pull 3', 'Pull 1']);
  assert.deepEqual(order('updated-desc'), ['Pull 2', 'Pull 3', 'Pull 1']);
  assert.deepEqual(order('created-asc'), ['Pull 2', 'Pull 3', 'Pull 1']);
  assert.deepEqual(order('created-desc'), ['Pull 1', 'Pull 3', 'Pull 2']);
  assert.deepEqual(order('comments-desc'), ['Pull 3', 'Pull 1', 'Pull 2']);
  // Recency, not the order GitHub returned them in or how long they have been open, decides between two assigned items.
  assert.equal(lead({ assigned: [issue(1, { opened: 900, hours: 6 }), issue(2, { opened: 5, hours: 2 })] }), 'Issue 2');
  assert.equal(lead({ assigned: [issue(1, { opened: 5, hours: 2 }), issue(2, { opened: 900, hours: 6 })] }), 'Issue 1');
  // The order never moves an item across tiers.
  for (const sort of ['updated-desc', 'created-asc', 'created-desc', 'comments-desc']) assert.equal(next({ assigned: [issue(1, { opened: 5, hours: 900 })], mentions: [issue(2, { opened: 900, hours: 0.1, node: { comments: { totalCount: 50 } } })] }, { sort }), 'Issue 1', sort);
  // What is not waiting on you follows the chosen order too, across its sections: here the custom search's issue is the most recent.
  const calm = { mine: [pull(1, { hours: 50, opened: 60, node: { comments: { totalCount: 1 } } }), pull(2, { hours: 1, opened: 900, node: { comments: { totalCount: 8 } } })], issues: [issue(3, { hours: 0.1, opened: 20, node: { ...own, comments: { totalCount: 3 } } })], custom_1: [issue(4, { hours: 0.01, opened: 400 })] };
  const settled = sort => { const result = run(inbox(calm), { options: { sort } }); return [result.next.title, ...result.queue.map(row => row.title)]; };
  assert.deepEqual(settled(undefined), ['Issue 4', 'Issue 3', 'Pull 2', 'Pull 1']);
  assert.deepEqual(settled('updated-desc'), ['Issue 4', 'Issue 3', 'Pull 2', 'Pull 1']);
  assert.deepEqual(settled('created-desc'), ['Issue 3', 'Pull 1', 'Issue 4', 'Pull 2']);
  assert.deepEqual(settled('created-asc'), ['Pull 2', 'Issue 4', 'Pull 1', 'Issue 3']);
  assert.deepEqual(settled('comments-desc'), ['Pull 2', 'Issue 3', 'Pull 1', 'Issue 4']);
  for (const sort of [undefined, 'created-desc', 'created-asc', 'comments-desc']) assert.deepEqual([run(inbox(calm), { options: { sort } }).needs_you, run(inbox(calm), { options: { sort } }).next.needs_you], [0, false], String(sort));
  // Only a tie falls back to where the items stood: the sections as drawn, and each in the order GitHub gave.
  const level = { mine: [pull(1), pull(2)], issues: [issue(3, { node: own })], custom_1: [issue(4)] };
  assert.deepEqual([lead(level), run(inbox(level)).queue.map(row => row.title)], ['Pull 1', ['Pull 2', 'Issue 3', 'Issue 4']]);
  assert.deepEqual(run(inbox({ custom_1: [issue(4)], issues: [issue(3, { node: own })], mine: [pull(2), pull(1)] })).queue.map(row => row.title), ['Pull 1', 'Issue 3', 'Issue 4']);
  // One of each, the more pressing the staler: the tiers decide, not the ages.
  const mixed = priority => run(inbox({
    reviews: [pull(1, { hours: 70 }), pull(2, { hours: 3, node: bot }), pull(3, { hours: 2, node: { isDraft: true } })],
    mine: [pull(4, { hours: 80, node: stuck }), pull(5, { hours: 85, node: approved }), pull(6, { hours: 0.5 })],
    assigned: [issue(7, { hours: 90 })], mentions: [issue(8, { hours: 60 })], issues: [issue(9, { hours: 55 }), issue(13, { hours: 0.2, node: own }), issue(14, { hours: 0.1, node: bot })],
    incoming: [pull(10, { hours: 50 }), pull(11, { hours: 1, node: bot }), pull(12, { hours: 4, node: { isDraft: true } })],
  }), { options: { priority } });
  const ranked = priority => { const result = mixed(priority); return [result.next.title, ...result.queue.map(row => row.title)]; };
  // A person's incoming pull request and new issue share a tier, by recency; the can-wait tier mixes the bots' and the drafts the same way;
  // and what is not waiting on you (your own issue, your pull request in review) comes last, most recent first.
  const tail = ['Issue 8', 'Pull 10', 'Issue 9', 'Issue 14', 'Pull 11', 'Pull 3', 'Pull 2', 'Pull 12', 'Issue 13', 'Pull 6'];
  assert.deepEqual(ranked('assigned'), ['Issue 7', 'Pull 4', 'Pull 5', 'Pull 1', ...tail]);
  assert.deepEqual(ranked('reviews'), ['Pull 1', 'Pull 4', 'Pull 5', 'Issue 7', ...tail]);
  assert.deepEqual(ranked('mine'), ['Pull 4', 'Pull 5', 'Issue 7', 'Pull 1', ...tail]);
  // All but your pull request in review and the issue you opened are waiting on you.
  for (const priority of ['assigned', 'reviews', 'mine']) assert.deepEqual([mixed(priority).needs_you, mixed(priority).needs_label, mixed(priority).total], [12, '11 more need you', 14], priority);
});

test('an incoming pull request from a person is waiting on you; a bot\'s or a draft can wait', () => {
  const read = (node, options = {}) => { const result = run(inbox({ incoming: [pull(1, { node })] }), { options }); return [result.next.action, result.next.reason, result.next.needs_you, result.next.notes]; };
  const bot = { author: { login: 'dependabot[bot]' } };
  const failing = { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } };
  assert.deepEqual(read({}), ['New PR', 'sam opened a pull request', true, []]);
  assert.deepEqual(read({ author: null }), ['New PR', 'Someone opened a pull request', true, []]);
  assert.deepEqual(read(failing), ['New PR', 'sam opened a pull request', true, ['Checks failing']]);
  assert.deepEqual(read({ reviewDecision: 'APPROVED' }), ['New PR', 'sam opened a pull request', true, ['Approved']]);
  assert.deepEqual(read(bot), ['New PR', 'Opened by dependabot', true, []]);
  assert.deepEqual(read({ author: { __typename: 'Bot', login: 'renovate' }, ...failing }), ['New PR', 'Opened by renovate', true, ['Checks failing']]);
  assert.deepEqual(read({ isDraft: true }), ['New PR', 'sam opened a draft', true, []]);
  assert.deepEqual(read({ isDraft: true, ...bot }), ['New PR', 'dependabot opened a draft', true, []]);
  // The section, its heading, its figure and the word on a row that has no section heading above it.
  const one = list({ incoming: { issueCount: 16, nodes: [pull(1), pull(2, { node: { isDraft: true } })] } });
  assert.deepEqual(one.counts, [{ key: 'incoming', tone: 'green', label: 'Incoming', title: 'Incoming pull requests', count: 16, count_label: '16' }]);
  assert.deepEqual(one.groups.map(group => [group.heading, group.count_label, group.items.map(item => [item.word, item.g, item.level])]), [['Incoming pull requests', '16', [['OPEN', 8, 0], ['DRAFT', 7, 0]]]]);
  assert.deepEqual(list({ incoming: [pull(1)] }, { group_by: 'none' }).groups[0].items.map(item => item.word), ['INCOMING']);
  assert.deepEqual(run(inbox({ incoming: [pull(1), pull(2)] })).queue.map(row => row.word), ['INCOMING']);
  // Hidden drafts leave the section and its figure.
  const hidden = list({ incoming: { issueCount: 16, nodes: [pull(1), pull(2, { node: { isDraft: true } })] } }, { drafts: 'hide' });
  assert.deepEqual([titles(hidden), hidden.counts[0].count], [[['Pull 1']], 15]);
  // A person's pull request ranks after a mention and ahead of a bot's or a draft, whatever the recency; those sit with the bot and draft review requests.
  const sections = {
    incoming: [pull(1, { hours: 1, node: bot }), pull(2, { hours: 2, node: { isDraft: true } }), pull(3, { hours: 30 }), pull(4, { hours: 20 })],
    reviews: [pull(5, { hours: 3, node: bot })], mentions: [issue(6, { hours: 40 })], mine: [pull(7, { hours: 0.1 })], issues: [issue(8, { hours: 0.1, node: { author: { login: 'kit' } } })],
  };
  for (const priority of ['assigned', 'reviews', 'mine']) {
    const result = run(inbox(sections), { options: { priority } });
    assert.deepEqual([result.next.title, ...result.queue.map(row => row.title)], ['Issue 6', 'Pull 4', 'Pull 3', 'Pull 1', 'Pull 2', 'Pull 5', 'Pull 7', 'Issue 8'], priority);
    assert.deepEqual([result.needs_you, result.needs_label], [6, '5 more need you'], priority);
  }
  // Alone, the ones that can wait still come before what is not waiting on you.
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 900, node: bot })], mine: [pull(2, { hours: 0.1 })], custom_1: [issue(3, { hours: 0.1 })] })).next.title, 'Pull 1');
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 900, node: { isDraft: true } })], issues: [issue(3, { hours: 0.1, node: { author: { login: 'kit' } } })] })).next.title, 'Pull 1');
  // A person's incoming pull request and a person's new issue are one tier: the more recent leads.
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 2 })], issues: [issue(3, { hours: 5 })] })).next.title, 'Pull 1');
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 5 })], issues: [issue(3, { hours: 2 })] })).next.title, 'Issue 3');
  // Any personal kind outranks a person's incoming pull request.
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 0.1 })], reviews: [pull(2, { hours: 900 })] })).next.title, 'Pull 2');
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 0.1 })], assigned: [issue(2, { hours: 900 })] })).next.title, 'Issue 2');
  assert.equal(run(inbox({ incoming: [pull(1, { hours: 0.1 })], mine: [pull(2, { hours: 900, node: { mergeable: 'CONFLICTING' } })] })).next.title, 'Pull 2');
});

test('the lead says what to do, why, and whether it is waiting on you', () => {
  const lead = (section, node, make = pull) => { const { action, reason, needs_you, notes } = run(inbox({ [section]: [make(1, { node })] })).next; return [action, reason, needs_you, notes]; };
  const failing = { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } };
  const pending = { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }] } };
  assert.deepEqual(lead('reviews', {}), ['Review', 'sam is waiting for your review', true, []]);
  assert.deepEqual(lead('reviews', { author: null }), ['Review', 'Someone is waiting for your review', true, []]);
  assert.deepEqual(lead('reviews', failing), ['Review', 'sam is waiting for your review', true, ['Checks failing']]);
  assert.deepEqual(lead('reviews', { isDraft: true }), ['Review draft', 'sam wants early eyes on a draft', true, []]);
  assert.deepEqual(lead('reviews', { author: { login: 'renovate[bot]' }, reviewDecision: 'APPROVED' }), ['Review', 'Opened by renovate', true, ['Approved']]);
  assert.deepEqual(lead('mine', { reviewDecision: 'CHANGES_REQUESTED' }), ['Make changes', 'A reviewer asked for changes on your pull request', true, []]);
  assert.deepEqual(lead('mine', failing), ['Fix checks', 'Checks are failing on your pull request', true, []]);
  assert.deepEqual(lead('mine', { mergeable: 'CONFLICTING' }), ['Fix conflicts', 'Your pull request conflicts with its base branch', true, []]);
  assert.deepEqual(lead('mine', { reviewDecision: 'APPROVED' }), ['Merge', 'Approved and ready to merge', true, []]);
  assert.deepEqual(lead('mine', { isDraft: true }), ['Draft', 'Your draft pull request', false, []]);
  assert.deepEqual(lead('mine', pending), ['Checks running', 'Checks are running on your pull request', false, []]);
  assert.deepEqual(lead('mine', { reviewDecision: 'REVIEW_REQUIRED' }), ['In review', 'Your pull request is waiting on a reviewer', false, []]);
  // Assigned work names who opened it, unless that was you (the fixtures are signed in as kit) or nobody is named.
  assert.deepEqual(lead('assigned', {}, issue), ['Assigned', 'Opened by sam', true, []]);
  assert.deepEqual(lead('assigned', { author: null }, issue), ['Assigned', 'Assigned to you', true, []]);
  assert.deepEqual(lead('assigned', { author: { login: 'kit' } }, issue), ['Assigned', 'Assigned to you', true, []]);
  assert.deepEqual(lead('assigned', failing), ['Assigned', 'Opened by sam', true, ['Checks failing']]);
  assert.deepEqual(lead('assigned', { author: { login: 'kit' }, ...failing }), ['Assigned', 'Assigned to you', true, ['Checks failing']]);
  assert.deepEqual(lead('assigned', { author: { login: 'renovate[bot]' } }), ['Assigned', 'Opened by renovate', true, []]);
  assert.deepEqual(lead('mentions', {}, issue), ['Reply', 'You were mentioned', true, []]);
  // An open issue somebody else opened is news; your own is only listed.
  assert.deepEqual(lead('issues', {}, issue), ['New issue', 'Opened by sam', true, []]);
  assert.deepEqual(lead('issues', { author: { login: 'dependabot[bot]' } }, issue), ['New issue', 'Opened by dependabot', true, []]);
  assert.deepEqual(lead('issues', { author: { login: 'kit' } }, issue), ['Issue', 'Issue opened by kit', false, []]);
  assert.deepEqual(lead('custom_1', pending), ['Custom', 'Pull request by sam', false, ['Checks running']]);
  // Where it is, how long it has been open, and the notes, whatever the details setting leaves on the rows.
  const node = { title: 'A title of more than sixty characters cannot afford the larger headline type', repository: { nameWithOwner: 'acme/site' }, comments: { totalCount: 4 }, labels: { nodes: [{ name: 'bug' }, { name: 'ui' }, { name: 'p3' }] } };
  const full = run(inbox({ reviews: [issue(9, { opened: 24 * 3, node })] }), { options: { details: 'none' } }).next;
  assert.deepEqual(full, { kind: 'issue', tone: 'yellow', action: 'Review', needs_you: true, title: node.title, middle: 'A title of more than sixty characters cannot afford...', brief: 'A title of more than sixty characters...', reason: 'sam is waiting for your review', where: 'acme/site #9', where_short: 'site #9', open: '1h', since: 'Updated', since_text: '1h ago',
    notes: ['4 comments', 'bug', 'ui'], detail: 'sam is waiting for your review · 4 comments · bug · ui', size: 0 });
  assert.deepEqual(run(inbox({ reviews: [pull(9, { node: { ...node, reviewDecision: 'APPROVED', comments: { totalCount: 1 } } })] })).next.notes, ['Approved', '1 comment', 'bug', 'ui']);
  // Short headlines can afford larger type.
  const size = title => run(inbox({ reviews: [pull(1, { node: { title } })] })).next.size;
  assert.deepEqual(['x'.repeat(16), 'x'.repeat(17), 'x'.repeat(60), 'x'.repeat(61)].map(size), [2, 1, 1, 0]);
});

test('the lead headline and the line under it are cut at a word to what their lines hold', () => {
  const next = (title, node = {}) => run(inbox({ reviews: [pull(1, { node: { title, ...node } })] })).next;
  const words = length => `${'abcd efg '.repeat(40).slice(0, length - 1)}z`;
  const limits = [['title', LEAD_TITLE], ['middle', LEAD_MIDDLE], ['brief', LEAD_BRIEF]];
  assert.ok(LEAD_BRIEF < LEAD_MIDDLE && LEAD_MIDDLE < LEAD_TITLE && LEAD_TITLE < LEAD_DETAIL);
  for (const [field, limit] of limits) {
    // At or under the limit nothing is cut.
    for (const length of [1, limit - 1, limit]) assert.equal(next(words(length))[field], words(length), `${field} of ${length}`);
    // Past it the text stops at a whole word, with room left for the dots.
    for (const length of [limit + 1, limit + 2, limit + 7, limit * 2, 300]) {
      const text = next(words(length))[field];
      const stem = text.slice(0, -3);
      assert.ok(text.endsWith('...') && text.length <= limit, `${field} of ${length}: ${text}`);
      assert.ok(words(length).startsWith(`${stem} `) && !stem.endsWith(' '), `${field} of ${length} stops at a word: ${text}`);
      assert.ok(stem.length > limit - 12, `${field} of ${length} keeps what fits: ${text}`);
    }
  }
  // The same headline at its three lengths: whole in the full view, cut for the narrow column, cut shorter for the small views.
  const headline = 'Speed up cold starts by loading the route table lazily instead of at import time';
  assert.deepEqual([LEAD_TITLE, LEAD_MIDDLE, LEAD_BRIEF, LEAD_DETAIL], [78, 56, 44, 120]);
  assert.deepEqual(limits.map(([field]) => next(headline)[field]), ['Speed up cold starts by loading the route table lazily instead of at import...', 'Speed up cold starts by loading the route table...', 'Speed up cold starts by loading the route...']);
  assert.equal(next('Return 409 when a booking overlaps an existing hold').brief, 'Return 409 when a booking overlaps an...');
  // Punctuation left hanging at the cut goes before the dots.
  assert.equal(next('Fix the parser: handle nested quotes, escapes, and unicode in string literals').brief, 'Fix the parser: handle nested quotes...');
  assert.equal(next('Tidy up the release notes for version 2 - and then publish them to the site').brief, 'Tidy up the release notes for version 2...');
  assert.equal(next('Bump lodash from 4.17.20 to 4.17.21. Afterwards refresh the lockfile').brief, 'Bump lodash from 4.17.20 to 4.17.21...');
  // The line under the headline joins the reason, the note, the comments and the labels, and is cut the same way.
  const labels = { labels: { nodes: [{ name: 'needs a much longer look from the platform team' }, { name: 'blocked on the upstream release of the renderer' }] } };
  const lead = next('Short', { reviewDecision: 'APPROVED', comments: { totalCount: 12 }, ...labels });
  const joined = 'sam is waiting for your review · Approved · 12 comments · needs a much longer look from the platform team · blocked on the upstream release of the renderer';
  assert.deepEqual([lead.reason, lead.notes, lead.brief, lead.middle, lead.title], ['sam is waiting for your review', ['Approved', '12 comments', labels.labels.nodes[0].name, labels.labels.nodes[1].name], 'Short', 'Short', 'Short']);
  assert.equal(lead.detail, 'sam is waiting for your review · Approved · 12 comments · needs a much longer look from the platform team · blocked...');
  assert.ok(lead.detail.length <= LEAD_DETAIL && joined.startsWith(`${lead.detail.slice(0, -3)} `));
  assert.equal(next('Short', { comments: { totalCount: 1 } }).detail, 'sam is waiting for your review · 1 comment');
  // A separator left at the cut is dropped as well.
  const filler = 'x'.repeat(LEAD_DETAIL - 38);
  const edge = next('Short', { labels: { nodes: [{ name: filler }, { name: 'tail' }] } });
  assert.equal(edge.detail, `sam is waiting for your review · ${filler}...`);
  // Headline size still follows the whole title.
  assert.equal(next(words(61)).size, 0);
});

// shorten() keeps most - 2 characters before the dots, so a cut that finds no space late enough comes out
// one character over its limit. Reported; the assertions allow that one character until it is settled.
test('a headline with no word to cut at is cut mid-word', () => {
  const next = title => run(inbox({ reviews: [pull(1, { node: { title } })] })).next;
  for (const [field, limit] of [['title', LEAD_TITLE], ['middle', LEAD_MIDDLE], ['brief', LEAD_BRIEF]]) {
    assert.equal(next('x'.repeat(limit))[field], 'x'.repeat(limit));
    for (const title of ['x'.repeat(limit + 1), 'x'.repeat(300), `ab ${'x'.repeat(300)}`]) {
      const text = next(title)[field];
      assert.ok(text.endsWith('...') && title.startsWith(text.slice(0, -3)), `${field}: ${text}`);
      assert.ok(text.length <= limit + 1 && text.length >= limit - 1, `${field}: ${text.length} characters for a limit of ${limit}`);
    }
  }
});

test('with nothing needing you the lead is the first item and says so', () => {
  // An issue you opened yourself is not news.
  const result = run(inbox({ mine: [pull(1, { node: { reviewDecision: 'REVIEW_REQUIRED' } }), pull(2, { opened: 900 })], issues: [issue(3, { node: { author: { login: 'kit' } } })] }));
  assert.deepEqual([result.next.title, result.next.needs_you, result.next.action], ['Pull 1', false, 'In review']);
  assert.deepEqual([result.needs_you, result.needs_label], [0, 'Nothing is waiting on you']);
  assert.deepEqual(result.queue.map(row => row.title), ['Pull 2', 'Issue 3']);
  // The label counts what else needs the reader once the lead is taken.
  const label = sections => { const { needs_you, needs_label } = run(inbox(sections)); return [needs_you, needs_label]; };
  assert.deepEqual(label({ reviews: [pull(1)], mine: [pull(2)] }), [1, 'The rest can wait']);
  assert.deepEqual(label({ reviews: [pull(1), pull(2)], mine: [pull(3)] }), [2, '1 more needs you']);
  assert.deepEqual(label({ reviews: [pull(1), pull(2), pull(3)] }), [3, '2 more need you']);
});

test('the lead leaves the board but not the counts, and a group it empties disappears', () => {
  const sections = { reviews: [pull(1)], mine: [pull(2), pull(3)] };
  const result = run(inbox(sections));
  assert.equal(result.layout, 'both');
  assert.equal(result.next.title, 'Pull 1');
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label, group.items.map(item => item.title)]), [['Your pull requests', '2', ['Pull 2', 'Pull 3']]]);
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count, entry.count_label]), [['mine', 2, '2'], ['reviews', 1, '1']]);
  assert.deepEqual([result.total, result.listed], [3, 2]);
  // A group that keeps other rows keeps its full count.
  const shared = run(inbox({ reviews: [pull(1), pull(4)], mine: [pull(2)] }));
  assert.deepEqual(shared.groups.map(group => [group.heading, group.count_label, group.items.map(item => item.title)]), [['Your pull requests', '1', ['Pull 2']], ['Review requests', '2', ['Pull 4']]]);
  // List only has no lead, so nothing is taken out.
  const listed = list(sections);
  assert.equal(listed.layout, 'list');
  assert.equal(listed.next, null);
  assert.deepEqual(titles(listed), [['Pull 2', 'Pull 3'], ['Pull 1']]);
  // The queue is in priority order, not the board's: the review request is the one item waiting on the reader.
  assert.deepEqual(listed.queue.map(row => row.title), ['Pull 1', 'Pull 2', 'Pull 3']);
  assert.deepEqual([listed.total, listed.listed, listed.solo], [3, 3, false]);
  assert.deepEqual([listed.needs_you, listed.needs_label], [1, '1 more needs you']);
});

test('a lead with nothing behind it is solo', () => {
  const only = run(inbox({ reviews: [pull(1)], mine: [] }));
  assert.ok(only.solo && !only.all_clear);
  assert.equal(only.next.title, 'Pull 1');
  assert.deepEqual([only.groups, only.queue, only.listed, only.total], [[], [], 0, 1]);
  assert.deepEqual([only.needs_you, only.needs_label], [1, 'The rest can wait']);
  assert.equal(run(inbox({ mine: [pull(1)] })).needs_label, 'Nothing is waiting on you');
  assert.equal(run(inbox({ reviews: [pull(1)], mine: [pull(2)] })).solo, false);
  // Without a lead a single item is an ordinary one-row list.
  const listed = list({ reviews: [pull(1)] });
  assert.ok(!listed.solo && listed.next === null);
  assert.deepEqual(titles(listed), [['Pull 1']]);
  assert.equal(run(inbox({ reviews: [pull(1)] }), { options: { layout: 'counts' } }).solo, false);
});

const SCREENS = ['OG landscape', 'OG portrait', 'X landscape', 'X portrait'];
const GROUPED = ['full', 'half_vertical'];
const QUEUED = ['half_horizontal', 'quadrant'];
// The rows of each group a screen shows, and the queue rows it shows, read back from the visibility bits.
const shown = (result, view, screen) => result.groups.map(group => group.items.filter(item => item.v[GROUPED.indexOf(view)] & 1 << screen).length);
const queued = (result, view, screen) => result.queue.filter(row => row.v[QUEUED.indexOf(view)] & 1 << screen).length;
// Rows to a line on one screen, from the grid classes the view is given.
const across = (result, view, screen) => Number(/grid--cols-(\d)$/.exec(result.cls[view].grid.split(' ')[screen])[1]);
const grid = cols => ['', 'portrait:', 'lg:', 'lg:portrait:'].map((prefix, screen) => `${prefix}grid--cols-${cols[screen]}`).join(' ');
const ONE_COLUMN = grid([1, 1, 1, 1]);
const mask = counts => position => counts.reduce((bits, count, screen) => bits + (position < count ? 1 << screen : 0), 0);

// The layout each screen should get, worked out from the measured capacities by the rule as the transform's
// comments state it, but dealt a different way: one line at a time, group after group, until lines or rows run out.
function expectedBoard(result, view) {
  const mode = result.next ? 'both' : 'list';
  const sizes = result.groups.map(group => group.items.length);
  // The full view draws meta as a second line; the narrow view moves the repository there too.
  const line = result.groups.some(group => group.items.some(item => (view === 'full' ? item.meta : item.line))) ? 0 : 1;
  const heading = result.groups.some(group => group.heading) ? HEADING[line] : 0;
  const needed = sizes.reduce((sum, size) => sum + size, 0) + sizes.length * heading;
  return [0, 1, 2, 3].map(screen => {
    const fit = room(view, mode, line, screen);
    // Only the full view pairs, only in landscape, and only when one column cannot hold everything.
    const cols = view === 'full' && screen % 2 === 0 && needed > fit ? 2 : 1;
    const groups = sizes.length ? Math.max(1, Math.min(sizes.length, Math.floor(fit / (heading + 1)))) : 0;
    const want = sizes.slice(0, groups).map(size => Math.ceil(size / cols));
    const lines = want.map(() => 0);
    let left = Math.max(groups, Math.floor(fit - groups * heading));
    while (left > 0 && lines.some((count, index) => count < want[index])) {
      for (let index = 0; index < groups && left > 0; index += 1) if (lines[index] < want[index]) { lines[index] += 1; left -= 1; }
    }
    return { fit, heading, cols, rows: sizes.map((size, index) => (index < groups ? Math.min(size, lines[index] * cols) : 0)) };
  });
}
// The queue rows each screen should show: whole lines only, two rows to a line where a strip with no lead pairs.
function expectedQueue(result, view) {
  const mode = result.next ? 'both' : 'list';
  return [0, 1, 2, 3].map(screen => {
    const fit = room(view, mode, 1, screen);
    const cols = view === 'half_horizontal' && !result.next && screen % 2 === 0 && result.queue.length > fit ? 2 : 1;
    return { cols, rows: Math.min(result.queue.length, Math.floor(fit) * cols) };
  });
}

test('the queue is everything but the lead in priority order, cut to each small screen', async () => {
  const result = run(await fixture('inbox'));
  // The rest of what is assigned, your stuck and approved pull requests, review requests from people (each most recently updated first),
  // a person's incoming pull request and new issue, the bots' review request and pull request, then what waits on others: your pull
  // requests and the issue you opened yourself.
  assert.equal(result.next.title, 'Bookings made at midnight UTC land on the wrong day');
  assert.deepEqual(result.queue.map(row => [row.word, row.title]), [
    ['ASSIGNED', 'Search ignores words with apostrophes'], ['ASSIGNED', 'Document the tile cache settings'],
    ['CHANGES', 'Paginate the availability endpoint'], ['APPROVED', 'Export a week of notes as one Markdown file'],
    ['REVIEW', 'Cache tile lookups behind a read-through layer'], ['REVIEW', 'Return 409 when a booking overlaps an existing hold'],
    ['INCOMING', 'Sort the tag list alphabetically'], ['ISSUE', 'Export loses the tags on archived notes'],
    ['REVIEW', 'Bump the map renderer to 4.2 and drop the WebGL1 fallback'], ['INCOMING', 'Bump the Markdown parser to 3.1'],
    ['RUNNING', 'Replace the hand-rolled debounce in the search box'], ['DRAFT', 'Add the high-contrast palette'], ['ISSUE', 'Write the import guide']]);
  assert.deepEqual(result.queue.map(row => [row.g, row.level]), [[9, 0], [8, 0], [0, 2], [3, 1], [4, 1], [4, 1], [8, 0], [9, 0], [4, 1], [8, 0], [5, 0], [7, 0], [9, 0]]);
  assert.deepEqual(result.queue.map(row => row.age), ['20h', '3d', '1h', '5h', '2h', '7h', '4h', '6h', '1d', '1d', '1d', '2d', '3d']);
  // Updated within the last day, which is marked unless that is switched off.
  assert.deepEqual(result.queue.map(row => row.fresh), [true, false, true, true, true, true, true, true, false, false, false, false, false]);
  assert.ok(result.queue.every(row => Object.keys(row).join() === 'g,level,word,title,age,fresh,v'));
  // v is [half horizontal, quadrant]: a row is shown on the screens that have a whole line for it, and beside the lead nothing pairs.
  const strip = expectedQueue(result, 'half_horizontal');
  const postcard = expectedQueue(result, 'quadrant');
  assert.deepEqual(result.queue.map(row => row.v), result.queue.map((row, position) => [mask(strip.map(screen => screen.rows))(position), mask(postcard.map(screen => screen.rows))(position)]));
  assert.deepEqual(strip.map(screen => screen.rows), [0, 1, 2, 3].map(screen => Math.min(13, Math.floor(room('half_horizontal', 'both', 1, screen)))));
  assert.deepEqual([0, 1, 2, 3].map(screen => queued(result, 'quadrant', screen)), postcard.map(screen => screen.rows));
  assert.ok(queued(result, 'quadrant', 0) >= 1 && queued(result, 'quadrant', 0) < queued(result, 'quadrant', 1), 'the landscape quadrant has the least room');
  assert.equal(result.cls.half_horizontal.grid, ONE_COLUMN);
  assert.equal(result.cls.quadrant.grid, ONE_COLUMN);
  // List only starts the queue with what would have led, and a landscape strip pairs its rows when one column cannot hold them.
  const listed = run(await fixture('inbox'), { options: { layout: 'list' } });
  assert.deepEqual(listed.queue.map(row => row.title), ['Bookings made at midnight UTC land on the wrong day', ...result.queue.map(row => row.title)]);
  const wide = expectedQueue(listed, 'half_horizontal');
  assert.equal(listed.cls.half_horizontal.grid, grid(wide.map(screen => screen.cols)));
  assert.deepEqual([wide[0].cols, wide[1].cols, wide[3].cols], [2, 1, 1], 'fourteen rows are more than a TRMNL OG strip holds in one column');
  assert.deepEqual([0, 1, 2, 3].map(screen => queued(listed, 'half_horizontal', screen)), wide.map(screen => screen.rows));
  assert.deepEqual([0, 1, 2, 3].map(screen => queued(listed, 'quadrant', screen)), expectedQueue(listed, 'quadrant').map(screen => screen.rows));
  assert.equal(listed.cls.quadrant.grid, ONE_COLUMN);
  const short = run(inbox({ reviews: times(3, index => pull(index)) }), { options: { layout: 'list' } });
  assert.equal(short.cls.half_horizontal.grid, ONE_COLUMN);
  // The queue stops at its limit however long the inbox is, and keeps its order when the board is regrouped.
  const busy = await fixture('busy');
  assert.equal(run(busy).queue.length, QUEUE_LIMIT);
  assert.equal(run(busy, { options: { layout: 'list' } }).queue.length, QUEUE_LIMIT);
  assert.deepEqual(run(busy, { options: { layout: 'list' } }).queue.slice(1).map(row => row.title), run(busy).queue.slice(0, QUEUE_LIMIT - 1).map(row => row.title));
  assert.deepEqual(run(busy, { options: { group_by: 'repository' } }).queue.map(row => row.title), run(busy).queue.map(row => row.title));
});

test('every screen shares its lines fairly between groups', async () => {
  for (const options of [{}, { layout: 'list' }]) {
    const result = run(await fixture('inbox'), { options });
    const mode = options.layout ? 'list' : 'both';
    const sizes = result.groups.map(group => group.items.length);
    assert.deepEqual(sizes, options.layout ? [3, 4, 3, 2, 2] : [2, 4, 3, 2, 2]);
    const full = expectedBoard(result, 'full');
    const column = expectedBoard(result, 'half_vertical');
    for (const screen of [0, 1, 2, 3]) {
      assert.deepEqual(shown(result, 'full', screen), full[screen].rows, `full ${SCREENS[screen]}`);
      assert.deepEqual(shown(result, 'half_vertical', screen), column[screen].rows, `half vertical ${SCREENS[screen]}`);
      // Five short groups: a screen shows every one it has a heading and a line for, from the first.
      for (const [view, board] of [['full', full], ['half_vertical', column]]) {
        const groups = Math.min(5, Math.floor(board[screen].fit / (board[screen].heading + 1)));
        assert.deepEqual(board[screen].rows.map(Boolean), sizes.map((size, index) => index < groups), `${view} ${SCREENS[screen]}`);
      }
    }
    // Under the lead, TRMNL OG landscape has room for four headings with a line each, so the last group waits; every other screen shows all five.
    const all = [true, true, true, true];
    const fourOnOg = [false, true, true, true];
    assert.deepEqual(full.map(screen => screen.rows.every(Boolean)), options.layout ? all : fourOnOg);
    assert.deepEqual(column.map(screen => screen.rows.every(Boolean)), options.layout ? all : fourOnOg);
    if (!options.layout) assert.deepEqual([full[0].rows[4], column[0].rows[4]], [0, 0]);
    // v is [full, half vertical]: one bit per screen that shows the row.
    assert.deepEqual(result.groups.map(group => group.items.map(item => item.v)),
      sizes.map((size, index) => times(size, position => [mask(full.map(screen => screen.rows[index]))(position - 1), mask(column.map(screen => screen.rows[index]))(position - 1)])));
    // take is the most rows any screen shows (the loop limit in the view), and the heading shows wherever a row does:
    // on every screen (15), or on all but TRMNL OG landscape (14) for the group that waits there.
    const heads = options.layout ? [15, 15, 15, 15, 15] : [15, 15, 15, 15, 14];
    assert.deepEqual(result.groups.map(group => [group.take_full, group.head_full]), sizes.map((size, index) => [Math.max(...full.map(screen => screen.rows[index])), heads[index]]));
    assert.deepEqual(result.groups.map(group => [group.take_half_vertical, group.head_half_vertical]), sizes.map((size, index) => [Math.max(...column.map(screen => screen.rows[index])), heads[index]]));
    const rows = sizes.reduce((sum, count) => sum + count, 0);
    const total = (view, screen) => shown(result, view, screen).reduce((sum, count) => sum + count, 0);
    // The full view shows every row on a screen exactly when the rows and their five headings fit its measured lines, two to a line in landscape.
    for (const screen of [0, 1, 2, 3]) {
      const lines = sizes.reduce((sum, size) => sum + Math.ceil(size / full[screen].cols), 0) + sizes.length * HEADING[1];
      assert.equal(total('full', screen) === rows, lines <= room('full', mode, 1, screen), `full ${SCREENS[screen]}`);
    }
    // Without a lead that is every screen; under the lead TRMNL OG is short of lines in both orientations.
    assert.deepEqual([0, 1, 2, 3].map(screen => total('full', screen) === rows), options.layout ? [true, true, true, true] : [false, false, true, true]);
    // The narrow column puts the repository on a second line, so no screen of either device shows everything.
    for (const screen of [0, 1, 2, 3]) {
      assert.ok(rows + sizes.length * HEADING[0] > room('half_vertical', mode, 0, screen), SCREENS[screen]);
      assert.ok(total('half_vertical', screen) < rows, SCREENS[screen]);
      // What is held back is less than a line's worth of room short of fitting.
      const used = total('half_vertical', screen) + shown(result, 'half_vertical', screen).filter(Boolean).length * HEADING[0];
      assert.ok(room('half_vertical', mode, 0, screen) - used < 1, `${SCREENS[screen]}: ${used} lines used`);
    }
    // Portrait holds more than landscape on both devices.
    for (const device of [0, 2]) assert.ok(total('half_vertical', device) < total('half_vertical', device + 1), SCREENS[device]);
  }
});

// What the sharing rule guarantees on every screen of every view, checked against the measured capacities.
function assertShared(result, label) {
  const mode = result.next ? 'both' : 'list';
  const sizes = result.groups.map(group => group.items.length);
  for (const view of GROUPED) {
    const slot = GROUPED.indexOf(view);
    // The full view draws meta as a second line; the narrow view moves the repository there too.
    const line = result.groups.some(group => group.items.some(item => (view === 'full' ? item.meta : item.line))) ? 0 : 1;
    const heading = result.groups.some(group => group.heading) ? HEADING[line] : 0;
    const rows = [0, 1, 2, 3].map(screen => shown(result, view, screen));
    for (const screen of [0, 1, 2, 3]) {
      const where = `${label}: ${view} ${SCREENS[screen]} shows ${rows[screen]} of ${sizes}`;
      const fit = room(view, mode, line, screen);
      const cols = across(result, view, screen);
      assert.deepEqual({ cols, rows: rows[screen] }, { cols: expectedBoard(result, view)[screen].cols, rows: expectedBoard(result, view)[screen].rows }, where);
      const lines = rows[screen].map(count => Math.ceil(count / cols));
      const visible = rows[screen].filter(Boolean).length;
      const used = lines.reduce((sum, count) => sum + count, 0) + visible * heading;
      assert.ok(used <= fit, `${where}: ${used} lines in ${fit}`);
      // Groups are dropped from the end, never from the middle, and only when one more heading and row would not fit.
      assert.ok(rows[screen].every((count, index) => count > 0 || rows[screen].slice(index).every(later => later === 0)), where);
      assert.ok(visible === sizes.length || (visible + 1) * (heading + 1) > fit, where);
      // A group has fewer lines than another only by one, or because it has no more rows.
      rows[screen].forEach((count, index) => assert.ok(count === 0 || count === sizes[index] || lines[index] >= Math.max(...lines) - 1, where));
      // Rows are held back only when less than a line is left.
      if (rows[screen].some((count, index) => count > 0 && count < sizes[index])) assert.ok(fit - used < 1, `${where}: ${used} lines in ${fit}`);
    }
    result.groups.forEach((group, index) => {
      // A row is shown wherever the row after it is; the heading goes with the first row.
      assert.ok(group.items.every((item, position) => position === 0 || (item.v[slot] & ~group.items[position - 1].v[slot]) === 0), `${label}: ${view} group ${index}`);
      assert.equal(group[`head_${view}`], group.items[0].v[slot], `${label}: ${view} group ${index}`);
      assert.equal(group[`take_${view}`], Math.max(...rows.map(counts => counts[index])), `${label}: ${view} group ${index}`);
    });
  }
  for (const view of QUEUED) {
    const slot = QUEUED.indexOf(view);
    for (const screen of [0, 1, 2, 3]) assert.equal(queued(result, view, screen), Math.min(result.queue.length, Math.floor(room(view, mode, 1, screen)) * across(result, view, screen)), `${label}: ${view} ${SCREENS[screen]}`);
    assert.equal(result.cls[view].grid, grid(expectedQueue(result, view).map(screen => screen.cols)), `${label}: ${view}`);
    assert.ok(result.queue.every((row, position) => position === 0 || (row.v[slot] & ~result.queue[position - 1].v[slot]) === 0), `${label}: ${view}`);
  }
}

test('a long group cannot crowd out the others, and spare lines are reused', async () => {
  const result = run(await fixture('busy'), { options: { mentions: 'on', issues: 'on' } });
  assert.equal(result.groups.length, 8);
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count_label]), [['assigned', '12'], ['mine', '27'], ['reviews', '14'], ['mentions', '143'], ['issues', '1.2K'], ['incoming', '16'], ['custom_1', '8'], ['custom_2', '6']]);
  // The lead is one of the twelve assigned items, and ten incoming pull requests came back of the sixteen.
  assert.deepEqual(result.groups.map(group => group.items.length), [11, 12, 12, 12, 12, 10, 8, 6]);
  for (const view of GROUPED) {
    const expected = expectedBoard(result, view);
    for (const screen of [0, 1, 2, 3]) {
      const rows = shown(result, view, screen);
      assert.deepEqual(rows, expected[screen].rows, `${view} ${SCREENS[screen]}`);
      // Eight groups of up to twelve rows never all fit, so no group gets more than a line over another, and the first is never starved.
      const lines = rows.filter(Boolean).map(count => Math.ceil(count / expected[screen].cols));
      assert.ok(lines.length >= 2 && Math.max(...lines) - Math.min(...lines) <= 1, `${view} ${SCREENS[screen]}: ${rows}`);
      // Every group a screen has no room for is one a heading and a row would not fit.
      assert.equal(lines.length, Math.min(8, Math.floor(expected[screen].fit / (expected[screen].heading + 1))), `${view} ${SCREENS[screen]}: ${rows}`);
    }
    assert.deepEqual(result.groups.map(group => group[`head_${view}`]), result.groups.map((group, index) => mask(expected.map(screen => screen.rows[index]))(0)), view);
  }
  // A short group takes what it has and the long one takes the lines that leaves.
  const uneven = run(inbox({ assigned: [issue(1), issue(2)], mine: times(12, index => pull(index + 9)) }));
  assert.equal(uneven.next.title, 'Issue 1');
  assert.deepEqual(uneven.groups.map(group => [group.heading, group.items.length]), [['Assigned to you', 1], ['Your pull requests', 12]]);
  for (const view of GROUPED) {
    const expected = expectedBoard(uneven, view);
    for (const screen of [0, 1, 2, 3]) {
      const [short, long] = shown(uneven, view, screen);
      assert.deepEqual([short, long], expected[screen].rows, `${view} ${SCREENS[screen]}`);
      const lines = Math.floor(expected[screen].fit - 2 * expected[screen].heading) - 1;
      assert.deepEqual([short, long], [1, Math.min(12, lines * expected[screen].cols)], `${view} ${SCREENS[screen]}`);
    }
  }
  // The same when the long group is drawn first: the short one keeps its line.
  const reversed = run(inbox({ reviews: [pull(1), pull(2)], mine: times(12, index => pull(index + 9)) }));
  assert.deepEqual(reversed.groups.map(group => [group.heading, group.items.length]), [['Your pull requests', 12], ['Review requests', 1]]);
  for (const view of GROUPED) {
    const expected = expectedBoard(reversed, view);
    for (const screen of [0, 1, 2, 3]) {
      const lines = Math.floor(expected[screen].fit - 2 * expected[screen].heading) - 1;
      assert.deepEqual(shown(reversed, view, screen), [Math.min(12, lines * expected[screen].cols), 1], `${view} ${SCREENS[screen]}`);
    }
  }
  // The guarantees hold for every fixture under every arrangement.
  const many = inbox({ reviews: times(20, index => pull(index)), mine: times(20, index => pull(index + 100)), assigned: times(20, index => issue(index + 200)), mentions: times(3, index => issue(index + 300)), issues: [issue(400)], incoming: times(5, index => pull(index + 500)) });
  const arrangements = [{}, { priority: 'reviews' }, { priority: 'mine', layout: 'list' }, { layout: 'list' }, { group_by: 'repository' }, { group_by: 'none' }, { details: 'none' }, { details: 'status,repo,owner,number,author,age,comments,labels' },
    { layout: 'list', group_by: 'repository', details: 'status,repo,owner,number,author,age,comments,labels' }, { layout: 'list', group_by: 'none', details: 'none' }, { max_items: 3 }, { max_items: 1, layout: 'list' }, { mine: 'attention', drafts: 'hide' }];
  for (const [name, data] of [['inbox', await fixture('inbox')], ['busy', await fixture('busy')], ['quiet', await fixture('quiet')], ['clear', await fixture('clear')], ['many', many]]) {
    for (const options of arrangements) assertShared(run(data, { options }), `${name} ${JSON.stringify(options)}`);
  }
  for (const length of [1, 2, 3, 5, 6, 7, 8, 9, 13, 20]) assertShared(run(inbox({ reviews: times(length, index => pull(index)), assigned: times(Math.ceil(length / 3), index => issue(index + 50)) })), `${length} review requests`);
});

test('lists are capped per group, and an ungrouped list may run longer', () => {
  const many = { reviews: times(20, index => pull(index)), mine: times(20, index => pull(index + 100)), assigned: times(20, index => issue(index + 200)) };
  // The lead comes out before the cap, so the first group still fills it.
  assert.deepEqual(run(inbox(many)).groups.map(group => group.items.length), [12, 12, 12]);
  assert.deepEqual(run(inbox(many)).groups.map(group => group.count_label), ['20', '20', '20']);
  assert.deepEqual(run(inbox(many), { options: { max_items: 4 } }).groups.map(group => group.items.length), [4, 4, 4]);
  // Assigned is drawn first and its first item leads, so its group starts at the second.
  assert.deepEqual(run(inbox(many), { options: { max_items: 2 } }).groups.map(group => [group.heading, group.items.map(item => item.title)]), [['Assigned to you', ['Issue 202', 'Issue 203']], ['Your pull requests', ['Pull 101', 'Pull 102']], ['Review requests', ['Pull 1', 'Pull 2']]]);
  assert.deepEqual(titles(run(inbox(many), { options: { max_items: 2, priority: 'reviews' } }))[0], ['Pull 2', 'Pull 3']);
  assert.deepEqual(list(many, { max_items: 99 }).groups.map(group => group.items.length), [12, 12, 12]);
  assert.equal(run(inbox(many), { options: { group_by: 'none' } }).groups[0].items.length, 40);
  assert.equal(run(inbox(many), { options: { group_by: 'none', max_items: 5 } }).groups[0].items.length, 5);
  // TRMNL OG landscape pairs a long list, two rows to each whole line; a second line under each title or a lead above leaves fewer lines.
  const rows = options => shown(run(inbox(many), { options: { group_by: 'none', ...options } }), 'full', 0)[0];
  const lines = (mode, line) => Math.floor(room('full', mode, line, 0));
  assert.equal(rows({}), 2 * lines('both', 1));
  assert.equal(rows({ details: 'none' }), 2 * lines('both', 1));
  assert.equal(rows({ details: 'repo,author' }), 2 * lines('both', 0));
  assert.equal(rows({ details: 'none', layout: 'list' }), 2 * lines('list', 1));
  assert.ok(lines('both', 0) < lines('both', 1) && lines('both', 1) < lines('list', 1));
});

test('the full view pairs rows on a landscape screen only when one column cannot hold them, and spells states out only in one column', async () => {
  const hidden = 'hidden portrait:hidden lg:hidden lg:portrait:hidden';
  // A lead and two rows: one column everywhere. TRMNL OG portrait is too narrow for the state's word.
  const small = run(inbox({ reviews: times(3, index => pull(index)) })).cls;
  assert.equal(small.full.grid, 'grid--cols-1 portrait:grid--cols-1 lg:grid--cols-1 lg:portrait:grid--cols-1');
  assert.equal(small.full.word, 'portrait:hidden lg:flex lg:portrait:flex');
  // Each landscape screen pairs on its own measure, the word goes where rows pair, and portrait never pairs.
  for (const result of [run(await fixture('inbox')), run(await fixture('busy')), run(await fixture('inbox'), { options: { layout: 'list' } })]) {
    const cols = expectedBoard(result, 'full').map(screen => screen.cols);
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
  const full = (rows, options = {}) => run(inbox({ reviews: times(rows + 1, index => pull(index)) }), { options });
  // An unprefixed class is the TRMNL OG landscape one; a shown word there needs no class at all.
  const wordless = (result, screen) => result.cls.full.word.split(' ').includes(`${['', 'portrait:', 'lg:', 'lg:portrait:'][screen]}hidden`);
  for (const screen of [0, 2]) {
    const rows = Math.floor(room('full', 'both', 1, screen));
    const flat = count => full(count, { group_by: 'none' });
    assert.equal(across(flat(rows), 'full', screen), 1, `${SCREENS[screen]} holds ${rows} rows in one column`);
    assert.ok(!wordless(flat(rows), screen), `${SCREENS[screen]} spells the state out in one column`);
    assert.equal(across(flat(rows + 1), 'full', screen), 2, `${SCREENS[screen]} pairs ${rows + 1} rows`);
    assert.ok(wordless(flat(rows + 1), screen), `${SCREENS[screen]} shows the glyph alone once paired`);
    assert.deepEqual(shown(flat(rows + 1), 'full', screen), [rows + 1]);
    assert.equal(across(flat(rows + 1), 'full', screen + 1), 1, 'portrait keeps one column');
  }
  const headed = Math.floor(room('full', 'both', 1, 0) - HEADING[1]);
  assert.ok(headed < Math.floor(room('full', 'both', 1, 0)), 'a heading costs TRMNL OG landscape a row');
  assert.deepEqual([across(full(headed), 'full', 0), across(full(headed + 1), 'full', 0)], [1, 2]);
  assert.deepEqual(shown(full(headed + 1), 'full', 0), [headed + 1]);
  // The other views show the glyph alone, and only a strip with no lead pairs.
  for (const result of [run(await fixture('inbox')), run(await fixture('busy')), run(await fixture('busy'), { options: { layout: 'list' } })]) {
    for (const view of ['half_horizontal', 'half_vertical', 'quadrant']) assert.equal(result.cls[view].word, hidden, view);
    for (const view of ['half_vertical', 'quadrant']) assert.equal(result.cls[view].grid, ONE_COLUMN, view);
  }
});

test('lines to spare buy larger type, one device at a time', async () => {
  const result = rows => run(inbox({ reviews: times(rows + 1, index => pull(index)) }));
  // How full a device is on its tighter screen: under 45% buys the largest type, under 65% the middle size.
  const tier = (rows, device) => { const filled = (rows + HEADING[1]) / Math.max(1, Math.min(room('full', 'both', 1, device * 2), room('full', 'both', 1, device * 2 + 1))); return filled <= 0.45 ? 2 : filled <= 0.65 ? 1 : 0; };
  // The middle size is the framework's default on TRMNL OG, so it has no class there.
  const title = [['title--small', '', 'title--large'], ['lg:title--base', 'lg:title--large', 'lg:title--xlarge']];
  const side = [['label--small', '', 'label--large'], ['lg:label--base', 'lg:label--large', 'lg:label--xlarge']];
  const seen = new Set();
  for (const rows of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    const { space, cls } = result(rows);
    const tiers = [tier(rows, 0), tier(rows, 1)];
    assert.deepEqual(space.full, tiers, `${rows} rows`);
    assert.equal(cls.full.title, ['title', ...tiers.map((size, device) => title[device][size])].filter(Boolean).join(' '), `${rows} rows`);
    assert.equal(cls.full.side, tiers.map((size, device) => side[device][size]).filter(Boolean).join(' '), `${rows} rows`);
    assert.ok(tiers[0] <= tiers[1], 'the larger device never has smaller type');
    tiers.forEach((size, device) => seen.add(`${device}:${size}`));
  }
  assert.deepEqual([...seen].sort(), ['0:0', '0:1', '0:2', '1:0', '1:1', '1:2'], 'every size on both devices was exercised');
  // A lead and one row: everything at its largest.
  assert.deepEqual(result(1).cls.full, { title: 'title title--large lg:title--xlarge', side: 'label--large lg:label--xlarge', glyph: 'w--10 h--10 lg:w--12 lg:h--12', inner: 'w--9 h--9 lg:w--11 lg:h--11',
    grid: ONE_COLUMN, where: 'w--8 lg:w--12', chip: 'w--44 portrait:w--auto lg:w--56 lg:portrait:w--56', word: 'portrait:hidden lg:flex lg:portrait:flex' });
  const inboxResult = run(await fixture('inbox'));
  assert.deepEqual(inboxResult.space, { full: [0, 0], half_horizontal: [0, 0], half_vertical: [0, 0], quadrant: [0, 0] });
  assert.deepEqual([inboxResult.cls.full.title, inboxResult.cls.full.side, inboxResult.cls.full.where], ['title title--small lg:title--base', 'label--small lg:label--base', 'w--24 lg:w--28']);
  assert.deepEqual(Object.keys(inboxResult.cls), ['full', 'half_horizontal', 'half_vertical', 'quadrant']);
  assert.ok(Object.values(inboxResult.cls).every(entry => Object.keys(entry).join() === 'title,side,glyph,inner,grid,where,chip,word'));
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
  assert.equal(few.tiles.quadrant.grid, 'grid--cols-4 portrait:grid--cols-2');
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

test('layout switches between the lead with its board, the board alone and the counts, and headings always carry counts', async () => {
  const data = await fixture('inbox');
  const both = run(data);
  assert.equal(both.layout, 'both');
  assert.ok(both.show_list && both.next);
  assert.deepEqual(both.groups.map(group => [group.count_label, group.items.length]), [['3', 2], ['4', 4], ['3', 3], ['2', 2], ['2', 2]]);
  const listed = run(data, { options: { layout: 'list' } });
  assert.equal(listed.layout, 'list');
  assert.ok(listed.show_list && listed.next === null);
  assert.deepEqual(listed.groups.map(group => [group.count_label, group.items.length]), [['3', 3], ['4', 4], ['3', 3], ['2', 2], ['2', 2]]);
  assert.equal(listed.listed, 14);
  const counts = run(data, { options: { layout: 'counts' } });
  assert.equal(counts.layout, 'counts');
  assert.ok(!counts.show_list && counts.next === null);
  assert.equal(counts.total, 14);
  assert.equal(run(data, { options: { layout: 'unknown' } }).layout, 'both');
  for (const result of [both, listed, counts]) assert.ok(!('show_counts' in result) && !('two_line' in result) && !('strip' in result));
});

test('a section that reports a figure but returns nothing to list falls back to the counts', () => {
  const drafts = { assigned: { issueCount: 25, nodes: [pull(1, { node: { isDraft: true } })] } };
  for (const layout of ['both', 'list']) {
    const result = run(inbox(drafts), { options: { drafts: 'hide', layout } });
    assert.deepEqual([result.status, result.show_list, result.all_clear, result.total, result.next, result.solo], ['ok', false, false, 24, null, false], layout);
    assert.deepEqual([result.groups, result.queue, result.counts.map(entry => entry.count_label)], [[], [], ['24']], layout);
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
  assert.ok(clear.all_clear && !clear.solo);
  assert.deepEqual([clear.groups, clear.queue, clear.next], [[], [], null]);
  assert.deepEqual([clear.total, clear.needs_you, clear.needs_label], [0, 0, 'Nothing is waiting on you']);
  const partial = run({ ...inbox({ reviews: [pull(1)] }), errors: [{ type: 'FORBIDDEN', path: ['mine'], message: 'Resource not accessible by personal access token' }] });
  assert.equal(partial.status, 'ok');
  assert.equal(partial.warning, 'Resource not accessible by personal access token');
  assert.equal(partial.next.title, 'Pull 1');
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
  const led = run(inbox(malformed));
  assert.deepEqual([led.next.title, led.solo, led.groups], ['Issue 5', true, []]);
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
  // The joined rows are in the chosen order, so the most recently updated of them leads and the rest follow.
  const led = run(inbox(sections));
  assert.equal(led.next.title, 'Pull 3');
  assert.deepEqual(titles(led), [['Issue 1', 'Pull 4', 'Issue 2']]);
  const onlyPulls = run(inbox({ mentions_prs: [pull(8)] }));
  assert.deepEqual(onlyPulls.counts.map(entry => [entry.key, entry.count]), [['mentions', 1]]);
  assert.deepEqual([onlyPulls.next.title, onlyPulls.next.action], ['Pull 8', 'Reply']);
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
      assert.match(step.c.where, /^w--(4|8|12|16|20|24|28|32|36|40|44|48|52|56|60|64|72|80|96)$/, view);
    }
  }
  // Beside a lead, the small views keep their rows below its headline.
  assert.ok(result.fit.quadrant.big.every(step => step.c.title.startsWith('title ')));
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

test('an open issue somebody else opened is news, a bot\'s can wait, and your own is only listed', () => {
  const kit = { author: { login: 'kit' } };
  const bot = { author: { login: 'dependabot[bot]' } };
  const sections = { issues: [issue(1, { hours: 5 }), issue(2, { hours: 0.1, node: kit }), issue(3, { hours: 1, node: bot }), issue(4, { hours: 9, node: { author: { login: 'ines' } } })] };
  const result = run(inbox(sections));
  // People's issues first, most recently updated first, then the bot's, then your own, however recent.
  assert.deepEqual([result.next.title, ...result.queue.map(row => row.title)], ['Issue 1', 'Issue 4', 'Issue 3', 'Issue 2']);
  assert.deepEqual([result.next.action, result.next.reason, result.next.needs_you], ['New issue', 'Opened by sam', true]);
  assert.deepEqual([result.needs_you, result.needs_label, result.total], [3, '2 more need you', 4]);
  // The board keeps GitHub's order under its heading, and every row is an issue whoever opened it.
  const board = list(sections);
  assert.deepEqual(board.groups.map(group => [group.heading, group.count_label, group.items.map(item => [item.title, item.word, item.g, item.level])]),
    [['Open issues', '4', [['Issue 1', 'ISSUE', 9, 0], ['Issue 2', 'ISSUE', 9, 0], ['Issue 3', 'ISSUE', 9, 0], ['Issue 4', 'ISSUE', 9, 0]]]]);
  const lead = (extra, options = {}) => { const { title, action, reason, needs_you } = run(inbox(extra), { options }).next; return [title, action, reason, needs_you]; };
  // Alone, your own issue leads as something that is not waiting on you, and a bot's as something that can wait.
  assert.deepEqual(lead({ issues: [issue(2, { node: kit })] }), ['Issue 2', 'Issue', 'Issue opened by kit', false]);
  assert.deepEqual(lead({ issues: [issue(3, { node: bot })] }), ['Issue 3', 'New issue', 'Opened by dependabot', true]);
  assert.deepEqual(lead({ issues: [issue(3, { node: { author: { __typename: 'Bot', login: 'renovate' } } }), issue(1, { hours: 900 })] }), ['Issue 1', 'New issue', 'Opened by sam', true]);
  assert.equal(run(inbox({ issues: [issue(2, { node: kit })] })).needs_label, 'Nothing is waiting on you');
  for (const priority of ['assigned', 'reviews', 'mine']) {
    const first = extra => lead(extra, { priority })[0];
    // Every personal kind and a mention outrank a new issue, however stale they are.
    assert.equal(first({ issues: [issue(1, { hours: 0.1 })], assigned: [issue(5, { hours: 900 })] }), 'Issue 5', priority);
    assert.equal(first({ issues: [issue(1, { hours: 0.1 })], reviews: [pull(5, { hours: 900 })] }), 'Pull 5', priority);
    assert.equal(first({ issues: [issue(1, { hours: 0.1 })], mine: [pull(5, { hours: 900, node: { ...kit, reviewDecision: 'APPROVED' } })] }), 'Pull 5', priority);
    assert.equal(first({ issues: [issue(1, { hours: 0.1 })], mentions: [issue(5, { hours: 900 })] }), 'Issue 5', priority);
    // A new issue outranks a bot's review request, a draft, and whatever is not waiting on you.
    assert.equal(first({ issues: [issue(1, { hours: 900 })], reviews: [pull(5, { hours: 0.1, node: bot })] }), 'Issue 1', priority);
    assert.equal(first({ issues: [issue(1, { hours: 900 })], incoming: [pull(5, { hours: 0.1, node: { isDraft: true } })] }), 'Issue 1', priority);
    assert.equal(first({ issues: [issue(1, { hours: 900 })], mine: [pull(5, { hours: 0.1, node: kit })], custom_1: [issue(6, { hours: 0.1 })] }), 'Issue 1', priority);
    // A bot's issue sits with the other things that can wait, by recency, and still ahead of what is not waiting on you.
    assert.equal(first({ issues: [issue(3, { hours: 0.1, node: bot })], incoming: [pull(5, { hours: 900 })] }), 'Pull 5', priority);
    assert.equal(first({ issues: [issue(3, { hours: 2, node: bot })], reviews: [pull(5, { hours: 1, node: bot })] }), 'Pull 5', priority);
    assert.equal(first({ issues: [issue(3, { hours: 1, node: bot })], reviews: [pull(5, { hours: 2, node: bot })] }), 'Issue 3', priority);
    assert.equal(first({ issues: [issue(3, { hours: 900, node: bot })], mine: [pull(5, { hours: 0.1, node: kit })] }), 'Issue 3', priority);
    // Your own issue waits behind all of them.
    assert.equal(first({ issues: [issue(2, { hours: 0.1, node: kit })], incoming: [pull(5, { hours: 900, node: bot })] }), 'Pull 5', priority);
  }
  // Found by a more pressing section as well, an issue takes that reading: assigned to you, or a mention.
  assert.deepEqual(lead({ issues: [issue(1)], assigned: [issue(1)] }), ['Issue 1', 'Assigned', 'Opened by sam', true]);
  assert.deepEqual(lead({ issues: [issue(2, { node: kit })], assigned: [issue(2, { node: kit })] }), ['Issue 2', 'Assigned', 'Assigned to you', true]);
  assert.deepEqual(lead({ issues: [issue(1)], mentions: [issue(1)] }), ['Issue 1', 'Reply', 'You were mentioned', true]);
  assert.deepEqual(lead({ issues: [issue(2, { node: kit })], mentions: [issue(2, { node: kit })] }), ['Issue 2', 'Reply', 'You were mentioned', true]);
});

test('figures worked out from one page of a longer section are marked as a lower bound', () => {
  const kit = { author: { login: 'kit' } };
  const site = { repository: { nameWithOwner: 'acme/site' } };
  const page = times(20, index => pull(index, { hours: index + 1 }));
  // Forty-five review requests, of which GitHub returned the first twenty.
  const sections = { reviews: { issueCount: 45, nodes: page }, mine: [pull(100, { node: { ...kit, ...site } })] };
  const result = run(inbox(sections));
  assert.deepEqual([result.next.title, result.needs_you, result.needs_label], ['Pull 1', 20, '19+ more need you']);
  // Section figures are GitHub's own, so they are exact.
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.count, entry.count_label]), [['mine', 1, '1'], ['reviews', 45, '45']]);
  assert.deepEqual(result.groups.map(group => [group.heading, group.count_label]), [['Your pull requests', '1'], ['Review requests', '45']]);
  assert.ok(!result.all_clear && !result.incomplete);
  // A repository's figure is counted from the rows that came back, the lead among them, so it is a lower bound too.
  const byRepo = run(inbox(sections), { options: { group_by: 'repository' } });
  assert.deepEqual(byRepo.groups.map(group => [group.heading, group.count_label]), [['site', '1+'], ['app', '20+']]);
  assert.equal(byRepo.needs_label, '19+ more need you');
  assert.deepEqual(list(sections, { group_by: 'repository', details: ['repo', 'owner'] }).groups.map(group => [group.heading, group.count_label]), [['acme/site', '1+'], ['acme/app', '20+']]);
  assert.deepEqual(run(inbox(sections), { options: { group_by: 'none' } }).groups.map(group => [group.heading, group.count_label]), [['', '']]);
  // A whole page of everything: the figures are exact.
  const whole = { reviews: page, mine: sections.mine };
  assert.equal(run(inbox(whole)).needs_label, '19 more need you');
  assert.deepEqual(run(inbox(whole), { options: { group_by: 'repository' } }).groups.map(group => [group.heading, group.count_label]), [['site', '1'], ['app', '20']]);
  // Any section that ran past its page makes them a lower bound, even one whose rows are not waiting on you.
  const long = { reviews: [pull(1), pull(2), pull(3)], issues: { issueCount: 1204, nodes: times(20, index => issue(index + 50, { node: kit })) } };
  assert.deepEqual([run(inbox(long)).needs_you, run(inbox(long)).needs_label], [3, '2+ more need you']);
  assert.deepEqual(run(inbox(long), { options: { group_by: 'repository' } }).groups.map(group => group.count_label), ['23+']);
  assert.equal(run(inbox({ reviews: [pull(1), pull(2), pull(3)], issues: times(20, index => issue(index + 50, { node: kit })) })).needs_label, '2 more need you');
  // One more is plural once it may be more than one.
  const label = reviews => run(inbox({ reviews })).needs_label;
  assert.equal(label([pull(1), pull(2)]), '1 more needs you');
  assert.equal(label({ issueCount: 9, nodes: [pull(1), pull(2)] }), '1+ more need you');
  // Hidden drafts come off the figure before it is compared with the page.
  const drafts = { assigned: { issueCount: 3, nodes: [pull(1, { node: { isDraft: true } }), issue(2), issue(3)] } };
  assert.equal(run(inbox(drafts), { options: { drafts: 'hide' } }).needs_label, '1 more needs you');
  assert.equal(run(inbox({ assigned: { issueCount: 30, nodes: drafts.assigned.nodes } }), { options: { drafts: 'hide' } }).needs_label, '1+ more need you');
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
  assert.deepEqual([failed.next, failed.groups, failed.queue, failed.show_list], [null, [], [], false]);
  const some = run({ ...inbox({ reviews: [pull(1)], mine: empty }), errors: refused });
  assert.deepEqual([some.all_clear, some.incomplete, some.next.title], [false, true, 'Pull 1']);
  // The failure is carried whatever the layout.
  for (const layout of ['both', 'list', 'counts']) assert.deepEqual([run({ ...clear, errors: refused }, { options: { layout } }).all_clear, run({ ...clear, errors: refused }, { options: { layout } }).incomplete], [false, true], layout);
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

test('the order sections are drawn in does not change where an item is listed or what leads', () => {
  const both = issue(3);
  const sections = { assigned: [both], issues: [both, issue(5, { hours: 2 })] };
  const usual = run(inbox(sections));
  const moved = run(inbox(sections), { options: { section_order: 'issues, assigned' } });
  assert.deepEqual(moved.counts.map(entry => entry.key), ['issues', 'assigned']);
  // The issue found by both stays under Assigned, which is where what matters most puts it.
  assert.deepEqual(list(sections, { section_order: 'issues, assigned' }).groups.map(group => [group.heading, group.items.map(item => item.title)]), [['Open issues', ['Issue 5']], ['Assigned to you', ['Issue 3']]]);
  assert.deepEqual(moved.next, usual.next);
});

test('a built-in section takes the title it is given and keeps its short tag', () => {
  const sections = { reviews: [pull(1)], assigned: [issue(3)], custom_4: [issue(8)] };
  const result = list(sections, { reviews_title: 'To review 🌱', custom_4_title: 'Blockers', group_by: 'none' });
  assert.deepEqual(result.counts.map(entry => [entry.key, entry.label, entry.title]), [['assigned', 'Assigned', 'Assigned to you'], ['reviews', 'To review', 'To review'], ['custom_4', 'Blockers', 'Blockers']]);
  const grouped = list(sections, { reviews_title: 'To review' });
  assert.deepEqual(grouped.groups.map(group => group.heading), ['Assigned to you', 'To review', 'Custom search 4']);
});

test('tones keep one meaning: blue issues, green pull requests, yellow asked of you, red broken', () => {
  const sections = { reviews: [pull(1)], mine: [pull(2)], assigned: [issue(3)], mentions: [issue(4)], issues: [issue(5)], incoming: [pull(6)], custom_1: [issue(7)] };
  const result = list(sections);
  assert.deepEqual(Object.fromEntries(result.counts.map(entry => [entry.key, entry.tone])), { assigned: 'blue', mine: 'green', reviews: 'yellow', mentions: 'yellow', issues: 'blue', incoming: 'green', custom_1: 'blue' });
  assert.deepEqual(result.groups.map(group => group.tone), ['blue', 'green', 'yellow', 'yellow', 'blue', 'green', 'blue']);
  // By repository a band has no one meaning, so it stays black; so does a custom section that mixes both kinds.
  assert.ok(list(sections, { group_by: 'repository' }).groups.every(group => group.tone === ''));
  assert.deepEqual(list({ custom_1: [issue(1), pull(2)], custom_2: [pull(3)] }).groups.map(group => group.tone), ['', 'green']);
  const lead = mine => run(inbox({ mine: [mine] })).next.tone;
  assert.equal(lead(pull(1, { node: { reviewDecision: 'CHANGES_REQUESTED' } })), 'red');
  assert.equal(lead(pull(1, { node: { mergeable: 'CONFLICTING' } })), 'red');
  assert.equal(lead(pull(1, { node: { reviewDecision: 'APPROVED' } })), 'green');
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
