#!/usr/bin/env node
// Writes synthetic GitHub GraphQL responses in the shape the polling body asks
// for: viewer, rateLimit and one search connection per section that is on.
// Repositories, people and titles are invented and deterministic. Record a
// real response with scripts/fetch-inbox.js when the shape needs checking; it
// goes to the ignored .cache/, since it names private work.
import { readFile, writeFile } from 'node:fs/promises';

const NOW = Date.parse('2026-12-18T14:00:00Z');
const HOUR = 3600000;
const ago = hours => new Date(NOW - hours * HOUR).toISOString();

function pull(repo, number, title, author, hours, extra = {}) {
  const { draft = false, review = null, checks = 'SUCCESS', mergeable = 'MERGEABLE', comments = 0, labels = [], opened = hours * 3 + 20 } = extra;
  return {
    __typename: 'PullRequest', number, title, updatedAt: ago(hours), createdAt: ago(opened), isDraft: draft, reviewDecision: review, mergeable,
    repository: { nameWithOwner: repo }, author: { login: author }, comments: { totalCount: comments }, labels: { nodes: labels.map(name => ({ name })) },
    commits: { nodes: [{ commit: { statusCheckRollup: checks ? { state: checks } : null } }] },
  };
}
function issue(repo, number, title, author, hours, extra = {}) {
  const { comments = 0, labels = [], opened = hours * 4 + 30 } = extra;
  return { __typename: 'Issue', number, title, updatedAt: ago(hours), createdAt: ago(opened), repository: { nameWithOwner: repo }, author: { login: author }, comments: { totalCount: comments }, labels: { nodes: labels.map(name => ({ name })) } };
}
const list = (nodes, issueCount = nodes.length) => ({ issueCount, nodes });
const response = sections => ({ data: { viewer: { login: 'marlowe' }, rateLimit: { remaining: 4987, resetAt: new Date(NOW + HOUR / 2).toISOString() }, ...sections } });

const reviews = [
  pull('northwind/atlas', 482, 'Cache tile lookups behind a read-through layer', 'priya-n', 2, { comments: 3, labels: ['performance'] }),
  pull('northwind/harbor-api', 1217, 'Return 409 when a booking overlaps an existing hold', 'tobias-k', 7, { checks: 'FAILURE', comments: 1 }),
  pull('northwind/atlas', 479, 'Bump the map renderer to 4.2 and drop the WebGL1 fallback', 'renovate[bot]', 26, { labels: ['dependencies'] }),
];
const mine = [
  pull('northwind/harbor-api', 1209, 'Paginate the availability endpoint', 'marlowe', 1, { review: 'CHANGES_REQUESTED', comments: 6 }),
  pull('marlowe/fieldnotes', 58, 'Export a week of notes as one Markdown file', 'marlowe', 5, { review: 'APPROVED', comments: 2 }),
  pull('northwind/atlas', 471, 'Replace the hand-rolled debounce in the search box', 'marlowe', 30, { review: 'REVIEW_REQUIRED', checks: 'PENDING' }),
  pull('northwind/design-tokens', 96, 'Add the high-contrast palette', 'marlowe', 52, { draft: true }),
];
const assigned = [
  issue('northwind/harbor-api', 1198, 'Bookings made at midnight UTC land on the wrong day', 'ines-r', 3, { comments: 9, labels: ['bug', 'priority'] }),
  issue('marlowe/fieldnotes', 51, 'Search ignores words with apostrophes', 'devon-w', 20, { comments: 2, labels: ['bug'] }),
  pull('northwind/atlas', 468, 'Document the tile cache settings', 'marlowe', 75, { review: 'REVIEW_REQUIRED', labels: ['docs'] }),
];
// Other people's pull requests in the reader's own repositories.
const incoming = [
  pull('marlowe/fieldnotes', 61, 'Sort the tag list alphabetically', 'devon-w', 4, { comments: 1 }),
  pull('marlowe/fieldnotes', 60, 'Bump the Markdown parser to 3.1', 'dependabot[bot]', 31, { labels: ['dependencies'] }),
];
// Open issues in the reader's own repositories: one from a stranger, one a note to self.
const issues = [
  issue('marlowe/fieldnotes', 62, 'Export loses the tags on archived notes', 'priya-n', 6, { comments: 1, labels: ['bug'] }),
  issue('marlowe/fieldnotes', 44, 'Write the import guide', 'marlowe', 90, { labels: ['docs'] }),
];

// Every section on, with more results than one page and titles of every length.
const subjects = [
  'Fix the flaky retry test', 'Speed up cold starts by loading the route table lazily instead of at import time',
  'Dark mode', 'Handle a timezone change while the booking form is open without losing what the customer typed',
  'Tidy the logger', 'Move the nightly export to the queue', 'Upgrade to Node 24', 'Stop the sidebar jumping when the scrollbar appears on Windows',
  'Typo in README', 'Let admins merge duplicate customer records', 'Trim the Docker image', 'Show a friendlier message when the payment provider times out during checkout',
];
const repos = ['northwind/atlas', 'northwind/harbor-api', 'northwind/design-tokens', 'marlowe/fieldnotes', 'open-cartography/tilekit', 'northwind/internal-developer-platform-docs'];
const people = ['priya-n', 'tobias-k', 'ines-r', 'devon-w', 'sakura-m', 'dependabot[bot]', 'a-very-long-contributor-handle'];
const reviewStates = [null, 'CHANGES_REQUESTED', 'APPROVED', 'REVIEW_REQUIRED'];
const checkStates = ['SUCCESS', 'FAILURE', 'PENDING', null];
function many(count, seed, kind) {
  return Array.from({ length: count }, (unused, index) => {
    const pick = (values, step) => values[(seed + index * step) % values.length];
    const hours = 1 + index * (seed % 5 + 2) + (index > 8 ? index * 40 : 0);
    const number = 900 - seed * 31 - index * 7;
    const asPull = kind === 'pull' || kind === 'mixed' && (seed + index) % 2 === 0;
    return asPull
      ? pull(pick(repos, 5), number, pick(subjects, 7), kind === 'mine' ? 'marlowe' : pick(people, 3), hours, { review: pick(reviewStates, 3), checks: pick(checkStates, 5), draft: index % 6 === 5, mergeable: index % 7 === 3 ? 'CONFLICTING' : 'MERGEABLE', comments: index * 2 % 9, labels: index % 3 ? [] : ['backend', 'needs-triage'] })
      : issue(pick(repos, 5), number, pick(subjects, 7), pick(people, 3), hours, { comments: index * 3 % 11, labels: index % 2 ? ['bug'] : ['good first issue', 'help wanted', 'frontend'] });
  });
}

const fixtures = {
  // A normal working day: the default sections with a handful each.
  'inbox.json': response({ reviews: list(reviews), mine: list(mine), assigned: list(assigned), issues: list(issues), incoming: list(incoming) }),
  // Everything switched on and every list longer than a screen.
  'busy.json': response({
    reviews: list(many(14, 1, 'pull')), mine: list(many(20, 2, 'pull'), 27), assigned: list(many(12, 3, 'mixed')),
    mentions: list(many(20, 4, 'mixed'), 143), issues: list(many(20, 5, 'issue'), 1204), incoming: list(many(10, 8, 'pull'), 16), custom_1: list(many(8, 6, 'issue')), custom_2: list(many(6, 7, 'pull')),
  }),
  // One thing waiting.
  'quiet.json': response({ reviews: list([reviews[0]]), mine: list([]), assigned: list([]), issues: list([]), incoming: list([]) }),
  // Nothing waiting anywhere.
  'clear.json': response({ reviews: list([]), mine: list([]), assigned: list([]), issues: list([]), incoming: list([]) }),
  // An account name about as long as GitHub allows, for the title bar.
  'long-login.json': { data: { ...response({ reviews: list(reviews), mine: list([]), assigned: list(assigned), issues: list(issues), incoming: list(incoming) }).data, viewer: { login: 'a-contributor-with-quite-a-long-name' } } },
  // GitHub answered some sections, all empty, and refused another.
  'partial.json': { ...response({ reviews: list([]), mine: list([]), assigned: list([]), issues: list([]) }), errors: [{ type: 'FORBIDDEN', path: ['incoming'], message: 'Resource not accessible by integration' }] },
  // A token saved with every section switched off.
  'no-sections.json': response({}),
  // The polling URL is empty until a token is saved, so nothing is fetched.
  'no-token.json': {},
  // GitHub's bodies for an invalid token, an exhausted rate limit and a token
  // that cannot read what was asked for.
  'error-auth.json': { message: 'Bad credentials', documentation_url: 'https://docs.github.com/graphql', status: '401' },
  'error-rate.json': { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] },
  'error-access.json': { data: null, errors: [{ type: 'FORBIDDEN', path: ['reviews'], message: 'Resource not accessible by personal access token' }] },
};

const directory = new URL('../fixtures/', import.meta.url);
for (const [name, value] of Object.entries(fixtures)) {
  const text = JSON.stringify(value, null, 2) + '\n';
  // An unchanged file is left alone: tests in other processes may be reading it.
  if (await readFile(new URL(name, directory), 'utf8').catch(() => '') !== text) await writeFile(new URL(name, directory), text);
}
console.log(`Wrote ${Object.keys(fixtures).length} fixtures.`);
