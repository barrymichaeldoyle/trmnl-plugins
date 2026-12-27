// TRMNL's default JavaScript runtime calls transform(input) after each poll.
// input is GitHub's GraphQL response ({ data, errors }) or its REST-style error
// body ({ message, status }), plus trmnl. The polling body decides which
// sections exist: each one that is switched on arrives as an alias under data.
// A thrown error would freeze the previous screen, so every path returns a
// status the views can explain.
const SECTIONS = [
  { key: 'reviews', title: 'Review requests', short: 'Reviews', tag: 'Review' },
  { key: 'mine', title: 'Your pull requests', short: 'Your PRs', tag: 'Yours' },
  { key: 'assigned', title: 'Assigned to you', short: 'Assigned', tag: 'Assigned' },
  { key: 'mentions', title: 'Mentions', short: 'Mentions', tag: 'Mention' },
  { key: 'issues', title: 'Open issues', short: 'Issues', tag: 'Issue' },
  { key: 'incoming', title: 'Incoming pull requests', short: 'Incoming', tag: 'Incoming' },
  { key: 'custom_1', title: 'Custom search', short: 'Custom', tag: 'Custom' },
  { key: 'custom_2', title: 'Custom search 2', short: 'Custom 2', tag: 'Custom' },
  { key: 'custom_3', title: 'Custom search 3', short: 'Custom 3', tag: 'Custom' },
  { key: 'custom_4', title: 'Custom search 4', short: 'Custom 4', tag: 'Custom' },
];
// Other names a section answers to in the Section order setting.
const ALIASES = {
  reviews: ['review', 'review requests'], mine: ['yours', 'your prs', 'your pull requests', 'my prs', 'my pull requests', 'pull requests', 'prs'],
  assigned: ['assigned to you', 'assigned to me'], mentions: ['mention'], issues: ['issue', 'open issues'], incoming: ['incoming prs', 'incoming pull requests'],
  custom_1: ['custom', 'custom section', 'custom section 1', 'first custom section'], custom_2: ['custom section 2', 'second custom section'],
  custom_3: ['custom section 3', 'third custom section'], custom_4: ['custom section 4', 'fourth custom section'],
};
// What matters most: the order of the three personal sections, which is also
// the order they are drawn in and the order the lead is chosen by.
const PRIORITIES = { assigned: ['assigned', 'mine', 'reviews'], reviews: ['reviews', 'mine', 'assigned'], mine: ['mine', 'assigned', 'reviews'] };
const DETAILS = ['status', 'repo', 'owner', 'number', 'author', 'age', 'comments', 'labels'];
const DEFAULT_DETAILS = ['status', 'repo', 'age'];
const VIEWS = ['full', 'half_horizontal', 'half_vertical', 'quadrant'];
// How many lines of rows fit in each view on TRMNL OG landscape, OG portrait,
// TRMNL X landscape and X portrait, with the lead above them (both) or
// without it (list), by whether rows carry a second line: [two lines, one
// line]. The full and half vertical views count board rows, the other two
// queue rows; the figures are lines and tenths of a line. Measured with pnpm --filter @trmnl/github-inbox measure; measure
// again after changing row, heading or lead markup or type sizes. A group
// heading costs HEADING lines.
const CAPACITY = {
  full: { both: [[5, 10.3, 7.7, 11.4], [7.5, 15.4, 12.6, 18.5]], list: [[8.7, 15.3, 11, 15], [13, 23, 17.9, 24.4]] },
  half_horizontal: { both: [[6.1, 7.3, 8.7, 7.6], [6.1, 7.3, 8.7, 7.6]], list: [[5.9, 10.9, 8.5, 11.7], [5.9, 10.9, 8.5, 11.7]] },
  half_vertical: { both: [[6.4, 12.7, 8.3, 11.8], [9.7, 19.3, 13.8, 19.4]], list: [[9, 15.8, 11.2, 15.2], [13.7, 24, 18.6, 25.3]] },
  quadrant: { both: [[1.6, 6.7, 3.6, 6.9], [1.6, 6.7, 3.6, 6.9]], list: [[6.1, 11.2, 8.7, 12], [6.1, 11.2, 8.7, 12]] },
};
const HEADING = [0.45, 0.75];
const MARGIN = 0.15;
// The views that draw the grouped board; the other two draw the queue.
const GROUPED = ['full', 'half_vertical'];
// The most rows the queue carries on any screen.
const QUEUE_LIMIT = 24;
// The most rows a grouped view carries: more than this fits no screen at a
// legible size, and every row adds to the markup.
const EMIT_LIMIT = 36;
// The most characters of the lead's headline in the full view, in the half
// vertical view and in two lines of the smallest ones, and of the line under it.
const LEAD_TITLE = 78;
const LEAD_MIDDLE = 56;
const LEAD_BRIEF = 44;
const LEAD_DETAIL = 120;
// Every row has one state. The order is the order of the glyphs that
// shared.liquid draws.
// Colour, for screens that print it (shared.liquid paints; every other screen
// keeps the black and white design). Each hue has one meaning: blue for issues
// and assigned work, green for pull requests, yellow for somebody asking you
// for something, and red only for what is broken.
const TONES = { assigned: 'blue', issues: 'blue', mine: 'green', incoming: 'green', reviews: 'yellow', mentions: 'yellow' };
const LEAD_TONES = { 'Make changes': 'red', 'Fix checks': 'red', 'Fix conflicts': 'red', Merge: 'green', 'New PR': 'green', Review: 'yellow', Reply: 'yellow' };
const STATES = [
  { key: 'changes', word: 'CHANGES', level: 2 },
  { key: 'failing', word: 'FAILING', level: 2 },
  { key: 'conflict', word: 'CONFLICT', level: 2 },
  { key: 'approved', word: 'APPROVED', level: 1 },
  { key: 'review', word: 'REVIEW', level: 1 },
  { key: 'running', word: 'RUNNING', level: 0 },
  { key: 'waiting', word: 'WAITING', level: 0 },
  { key: 'draft', word: 'DRAFT', level: 0 },
  { key: 'open', word: 'OPEN', level: 0 },
  { key: 'issue', word: 'ISSUE', level: 0 },
];
// Row type by how much room a device has to spare (space): each entry is the
// class for TRMNL OG, then for TRMNL X. chip is the width of a state with its
// word, and CHAR the width of one character of the side type, which sizes the
// repository column.
const TYPE = [
  { title: ['title--small', 'lg:title--base'], side: ['label--small', 'lg:label--base'], glyph: ['w--6 h--6', 'lg:w--8 lg:h--8'], inner: ['w--5 h--5', 'lg:w--7 lg:h--7'], chip: ['w--28', 'w--36'], char: [7.2, 8.2] },
  { title: ['', 'lg:title--large'], side: ['', 'lg:label--large'], glyph: ['w--8 h--8', 'lg:w--10 lg:h--10'], inner: ['w--7 h--7', 'lg:w--9 lg:h--9'], chip: ['w--36', 'w--44'], char: [8.4, 10] },
  { title: ['title--large', 'lg:title--xlarge'], side: ['label--large', 'lg:label--xlarge'], glyph: ['w--10 h--10', 'lg:w--12 lg:h--12'], inner: ['w--9 h--9', 'lg:w--11 lg:h--11'], chip: ['w--44', 'w--56'], char: [10.6, 12.5] },
];
// Rows for a screen far larger than its type, such as TRMNL Frame, largest
// first; the fitting script reaches for these only there. chip is the width of
// a state with its word and char the width of one character of the side type.
const BIG = [
  { title: 'value value--xlarge', side: 'label--xxlarge', glyph: 'w--20 h--20', inner: 'w--16 h--16', chip: 72, char: 16.5 },
  { title: 'value value--large', side: 'label--xxlarge', glyph: 'w--16 h--16', inner: 'w--14 h--14', chip: 64, char: 16.5 },
  { title: 'title title--xxlarge', side: 'label--xlarge', glyph: 'w--12 h--12', inner: 'w--10 h--10', chip: 52, char: 14 },
  { title: 'title title--xlarge', side: 'label--large', glyph: 'w--10 h--10', inner: 'w--8 h--8', chip: 44, char: 11.5 },
];
// The framework's width steps, for a column sized to its text.
const WIDTHS = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96];
// Count figures take the largest framework value size that fits their column
// and, in the counts-only grid, the height of the view. WIDTH and HEIGHT are the
// content box of each view in CSS px on the same four screens; LABEL is the
// height of a figure's caption with the gap beneath it.
const VALUE_SIZES = [['xsmall', 20], ['small', 26], ['base', 38], ['large', 58], ['xlarge', 74], ['xxlarge', 96], ['xxxlarge', 128], ['mega', 170]];
const PREFIXES = ['', 'portrait:', 'lg:', 'lg:portrait:'];
const WIDTH = { full: [770, 455, 1010, 755], half_horizontal: [770, 435, 1010, 735], half_vertical: [375, 215, 495, 365], quadrant: [375, 215, 495, 365] };
const HEIGHT = { full: [380, 700, 650, 910], half_horizontal: [150, 310, 270, 400], half_vertical: [380, 700, 650, 910], quadrant: [150, 310, 270, 440] };
const LABEL = { full: [34, 34, 52, 52], half_horizontal: [26, 26, 38, 38], half_vertical: [26, 26, 38, 38], quadrant: [26, 26, 38, 38] };
const GAP = [12, 12, 20, 20];
// The polling body asks for this many items per section.
const PAGE = 20;
// Keeps the merge variables small however many sections are on: the most
// rows in one group, and in a list with no groups.
const GROUP_LIMIT = 12;
const LIST_LIMIT = 40;
const HOUR = 3600000;

function transform(input) {
  const source = input && typeof input === 'object' ? input : {};
  const options = source.trmnl?.plugin_settings?.custom_fields_values || {};
  const raw = source.data && typeof source.data === 'object' && !Array.isArray(source.data) ? source.data : null;
  const body = raw && joinHalves(raw);
  const errors = Array.isArray(source.errors) ? source.errors.filter(error => error && typeof error === 'object') : [];
  const complaint = clean(String(source.message || errors[0]?.message || '')).slice(0, 160);
  const present = body ? SECTIONS.filter(section => body[section.key] && Array.isArray(body[section.key].nodes)) : [];
  const login = typeof body?.viewer?.login === 'string' ? body.viewer.login : '';
  if (!present.length) {
    if (Number(source.status) === 401 || /bad credentials|requires authentication/i.test(complaint)) return { status: 'auth' };
    if (errors.some(error => error.type === 'RATE_LIMITED') || /rate limit/i.test(complaint)) return { status: 'rate' };
    if (errors.some(error => error.type === 'FORBIDDEN') || Number(source.status) === 403 || /not accessible|saml|forbidden/i.test(complaint)) return { status: 'access', detail: complaint };
    if (complaint) return { status: 'error', detail: complaint };
    // No response at all: the polling URL is empty until a token is saved.
    if (!body) return { status: 'setup' };
    return { status: 'no_sections', login };
  }

  const now = Date.now();
  const details = chosenDetails(options.details);
  const grouping = ['repository', 'none'].includes(options.group_by) ? options.group_by : 'section';
  const layout = ['list', 'counts'].includes(options.layout) ? options.layout : 'both';
  const sort = ['created-desc', 'created-asc', 'comments-desc'].includes(options.sort) ? options.sort : 'updated-desc';
  // Recent activity is marked unless it is switched off; a day is the default.
  const highlight = (options.highlight === 'off' ? 0 : Number(options.highlight) > 0 ? Number(options.highlight) : 24) * HOUR;
  const priority = PRIORITIES[options.priority] || PRIORITIES.assigned;
  // The three personal sections in the chosen order, then the rest as listed.
  const place = key => (priority.includes(key) ? priority.indexOf(key) : priority.length + SECTIONS.findIndex(section => section.key === key));
  const shown = [...present].sort((a, b) => place(a.key) - place(b.key));
  const titled = key => clean(String(options[`${key}_title`] || '')).slice(0, 40);
  // Section order: the sections the installer lists, by key, usual name or
  // their own title, come first in that order; the rest keep their places.
  const plain = text => String(text || '').toLowerCase().replace(/[\s_-]+/g, '');
  const asked = String(options.section_order || '').split(/[,;\n>]+/).map(name => plain(clean(name).slice(0, 40))).filter(Boolean).map(name => {
    // The installer's own titles come first, so one called "Reviews" means theirs.
    const match = SECTIONS.find(section => titled(section.key) && plain(titled(section.key)) === name)
      || SECTIONS.find(section => [section.key, section.title, section.short, ...(ALIASES[section.key] || [])].map(plain).includes(name));
    return match ? match.key : '';
  }).filter((key, index, list) => key && list.indexOf(key) === index);
  const hideDrafts = options.drafts === 'hide';
  const most = grouping === 'none' ? LIST_LIMIT : GROUP_LIMIT;
  const limit = Math.min(most, Math.max(1, Math.round(Number(options.max_items)) || most));

  // An item listed in an earlier section is not repeated in a later one, but
  // it remembers every section that found it: a pull request you wrote and
  // assigned to yourself is still yours to fix.
  const seen = new Set();
  const found = new Map();
  let partial = false;
  // A custom section named in Section order takes its items first: it was asked for by name, and would otherwise lose them to a built-in one.
  const claims = [...asked.filter(key => key.startsWith('custom_')).map(key => shown.find(section => section.key === key)).filter(Boolean), ...shown];
  const sections = [...new Set(claims)].map(section => {
    const result = body[section.key];
    const nodes = result.nodes.filter(node => node && ['PullRequest', 'Issue'].includes(node.__typename) && node.repository?.nameWithOwner);
    let items = nodes.map(node => toItem(node, section, { now, sort, highlight }));
    // Two halves of one search are put back in order: its own, when a custom search names one.
    if (result.joined) items.sort(comparator(ownSort(options[`${section.key}_query`]) || sort));
    let count = Math.max(Number(result.issueCount) || 0, items.length);
    // The search already leaves drafts out of pull request sections; mixed
    // sections lose them here, so their count drops by what was removed.
    if (hideDrafts) { const kept = items.filter(item => !item.draft); count -= items.length - kept.length; items = kept; }
    // More results than the page that was fetched: figures worked out from the page are a lower bound.
    if (count > nodes.length) partial = true;
    let approximate = false;
    if (section.key === 'mine' && options.mine === 'attention') {
      // Review and check state are not search qualifiers that combine with OR,
      // so the filter runs on the page that was fetched.
      approximate = count > nodes.length;
      items = items.filter(item => item.attention);
      count = items.length;
    }
    // The installer's own name for a section; a built-in one keeps its short tag.
    const named = titled(section.key);
    const custom = section.key.startsWith('custom_');
    for (const item of items) found.set(item.id, [...(found.get(item.id) || []), section.key]);
    const fresh = items.filter(item => !seen.has(item.id));
    for (const item of fresh) seen.add(item.id);
    return { key: section.key, title: named || section.title, short: named || section.short, tag: (custom && named) || section.tag, count, count_label: `${compact(count)}${approximate ? '+' : ''}`, items: fresh };
  });
  // Items are shared out in the order of what matters most, then the sections are drawn in the order asked for.
  if (asked.length) {
    const usual = shown.map(section => section.key);
    const spot = key => (asked.includes(key) ? asked.indexOf(key) : asked.length + usual.indexOf(key));
    sections.sort((a, b) => spot(a.key) - spot(b.key));
  }

  // What every section said about an item also decides how its row is drawn:
  // a request for your review stays one under Assigned, and your own pull
  // request still says it is waiting on a reviewer.
  for (const section of sections) {
    for (const item of section.items) {
      item.found = found.get(item.id) || [section.key];
      item.own = Boolean(login) && item.author === login;
      if (!item.status && item.pending && item.found.includes('mine')) item.status = 'Awaiting review';
    }
  }
  const all = sections.flatMap(section => section.items.map(item => ({ ...item, tag: section.tag })));
  // One line of priority across every section: the first item leads the
  // screen, and the small views list the rest in this order.
  const latest = comparator(sort);
  const ranked = all.map(item => ({ ...item, ...best(item, item.found, priority) }))
    .map((item, position) => ({ item, position }))
    .sort((a, b) => a.item.tier - b.item.tier || latest(a.item, b.item) || a.position - b.position)
    .map(entry => entry.item);
  const lead = layout === 'both' ? ranked[0] : null;
  const rest = lead ? ranked.slice(1) : ranked;
  const listed = item => !lead || item.id !== lead.id;

  let groups;
  if (grouping === 'section') {
    groups = sections.map(section => ({ tone: toneOf(section), heading: section.title, count_label: section.count_label, items: section.items.filter(listed).map(item => ({ ...item, tag: section.tag })) }));
  } else {
    const ordered = all.filter(listed).sort(comparator(sort));
    if (grouping === 'none') groups = [{ heading: '', count_label: '', items: ordered }];
    else {
      const byRepo = new Map();
      for (const item of ordered) byRepo.set(item.repo_full, [...(byRepo.get(item.repo_full) || []), item]);
      // A repository's figure counts the lead too, as a section's does.
      const open = repo => all.filter(item => item.repo_full === repo).length;
      groups = [...byRepo].map(([repo, items]) => ({ heading: details.has('owner') ? repo : repo.split('/')[1], count_label: `${open(repo)}${partial ? '+' : ''}`, items }));
    }
  }
  groups = groups.filter(group => group.items.length).map(group => ({
    tone: group.tone || '', heading: group.heading, count_label: group.count_label,
    items: group.items.slice(0, limit).map(item => boardRow(item, details, grouping)),
  }));
  const queue = rest.slice(0, QUEUE_LIMIT).map(item => { const row = boardRow(item, details, 'none'); return { g: row.g, level: row.level, word: row.word, title: row.title, age: row.age, fresh: row.fresh, v: [] }; });
  // The views carry more rows than the smallest screens hold. The script in
  // shared.liquid measures the screen it is drawn on and shows what fits; the
  // figures below are what the markup shows before that script runs, worked out
  // for the two TRMNL models.
  // Which rows each screen shows, so one long group cannot crowd out the
  // others: on every screen each group gets an equal share of the rows that fit
  // and spare rows go to the groups that can still use them, in order. A row or
  // heading carries one bit per screen (1 OG landscape, 2 OG portrait, 4 X
  // landscape, 8 X portrait) for each view it appears in; shared.liquid turns
  // the bits into the framework's responsive display classes. The full and
  // half vertical views draw the groups; the two small views draw the queue.
  const sizes = groups.map(group => group.items.length);
  const rowCount = sizes.reduce((sum, size) => sum + size, 0);
  const worded = details.has('status');
  const longest = Math.max(0, ...groups.flatMap(group => group.items.map(item => item.where.length)));
  const space = {};
  const cls = {};
  const fit = {};
  // Rows are emitted a round at a time, one from each group, up to EMIT_LIMIT.
  const emitted = share(sizes, EMIT_LIMIT);
  groups.forEach((group, index) => { group.emit = emitted[index]; });
  groups.forEach(group => { group.items.forEach(item => { item.v = []; }); });
  for (const view of VIEWS) {
    const grouped = GROUPED.includes(view);
    // The narrow view moves the repository under the title.
    const lines = grouped ? (groups.some(group => group.items.some(item => item.meta || (view !== 'full' && item.where))) ? 0 : 1) : 1;
    const heading = grouped && groups.some(group => group.heading) ? HEADING[lines] : 0;
    // A sliver is held back so a row that fits to the pixel is not shaved.
    const fits = CAPACITY[view][lead ? 'both' : 'list'][lines].map(fit => fit - MARGIN);
    const needed = grouped ? rowCount + groups.length * heading : queue.length;
    // A landscape screen keeps one wide column, with each state spelt out,
    // while that holds everything; past that rows go two to a line and the
    // state shrinks to its glyph. The strip does the same when it has no lead.
    const paired = view === 'full' || (view === 'half_horizontal' && !lead);
    const cols = fits.map((fit, screen) => (paired && screen % 2 === 0 && needed > fit ? 2 : 1));
    // Lines to spare on both of a device's screens buy larger type (1), or
    // much larger (2).
    const tiers = [0, 1].map(device => {
      const filled = needed / Math.max(1, Math.min(fits[device * 2], fits[device * 2 + 1]));
      return filled <= 0.45 ? 2 : filled <= 0.65 ? 1 : 0;
    });
    space[view] = tiers;
    const words = cols.map((count, screen) => view === 'full' && worded && count === 1 && screen !== 1);
    const pair = key => tiers.map((tier, device) => TYPE[tier][key][device]).filter(Boolean).join(' ');
    cls[view] = {
      title: `title ${pair('title')}`.trim(), side: pair('side'), glyph: pair('glyph'), inner: pair('inner'),
      grid: PREFIXES.map((prefix, screen) => `${prefix}grid--cols-${cols[screen]}`).join(' '),
      // The repository column is as wide as its longest entry, within reason.
      where: tiers.map((tier, device) => `${device ? 'lg:' : ''}w--${column(Math.min(longest, cols[device * 2] === 2 ? 14 : 26) * TYPE[tier].char[device], 72)}`).join(' '),
      chip: PREFIXES.map((prefix, screen) => `${prefix}${words[screen] ? TYPE[tiers[screen < 2 ? 0 : 1]].chip[screen < 2 ? 0 : 1] : 'w--auto'}`).join(' '),
      word: PREFIXES.map((prefix, screen) => (words[screen] ? (prefix ? `${prefix}flex` : '') : `${prefix}hidden`)).filter(Boolean).join(' '),
    };
    // Every arrangement the fitting script may choose from, best first: it
    // takes the one that shows the most rows on the screen it finds, and the
    // earliest of those. min is the least width the title needs, in ems.
    const arrangement = (tier, across, withWords) => ({
      title: ['title', ...TYPE[tier].title].filter(Boolean).join(' '), side: TYPE[tier].side.filter(Boolean).join(' '),
      glyph: TYPE[tier].glyph.join(' '), inner: TYPE[tier].inner.join(' '),
      grid: `grid--cols-${across}`,
      where: [0, 1].map(device => `${device ? 'lg:' : ''}w--${column(Math.min(longest, across === 2 ? 14 : 26) * TYPE[tier].char[device], 72)}`).join(' '),
      chip: withWords ? `${TYPE[tier].chip[0]} lg:${TYPE[tier].chip[1]}` : 'w--auto',
      word: withWords ? '' : 'hidden',
    });
    const grand = (size, across, withWords) => ({
      title: BIG[size].title, side: BIG[size].side, glyph: BIG[size].glyph, inner: BIG[size].inner,
      grid: `grid--cols-${across}`,
      where: `w--${column(Math.min(longest, across === 2 ? 14 : 26) * BIG[size].char, 96)}`,
      chip: withWords ? `w--${BIG[size].chip}` : 'w--auto',
      word: withWords ? '' : 'hidden',
    });
    // Rows never outgrow the lead's headline.
    const allowed = lead ? [1, 0] : [2, 1, 0];
    // On a big screen a size is settled once it shows this many rows.
    const enough = grouped ? 10 : 4;
    fit[view] = {
      now: cls[view],
      // Each size is tried in every arrangement before a smaller one.
      big: (lead && view !== 'full' ? [2, 3] : [0, 1, 2, 3]).flatMap(size => [
        ...(view === 'full' && worded ? [{ min: 14, g: size, enough, c: grand(size, 1, true) }] : []),
        { min: 10, g: size, enough, c: grand(size, 1, false) },
        ...(paired ? [{ min: 10, g: size, enough, c: grand(size, 2, false) }] : []),
      ]),
      // Larger type comes before a spelt-out state, which needs a wide row.
      steps: [
        ...allowed.flatMap(tier => [
          ...(view === 'full' && worded ? [{ min: 16, c: arrangement(tier, 1, true) }] : []),
          { min: 8, c: arrangement(tier, 1, false) },
        ]),
        ...(paired ? [{ min: 8, c: arrangement(0, 2, false) }] : []),
      ],
    };
    if (!grouped) {
      queue.forEach((row, position) => row.v.push(fits.reduce((bits, fit, screen) => bits + (position < Math.floor(fit) * cols[screen] ? 1 << screen : 0), 0)));
      continue;
    }
    // A screen shows as many groups as fit with a heading and one line each,
    // then shares the lines left after their headings; a line holds one row,
    // or two where rows are paired.
    const takes = fits.map((fit, screen) => {
      const shown = Math.max(groups.length ? 1 : 0, Math.min(groups.length, Math.floor(fit / (heading + 1))));
      const room = Math.max(shown, Math.floor(fit - shown * heading));
      const across = cols[screen];
      const lineTakes = share(sizes.slice(0, shown).map(size => Math.ceil(size / across)), room);
      return [...lineTakes.map((taken, index) => Math.min(sizes[index], taken * across)), ...sizes.slice(shown).map(() => 0)];
    });
    groups.forEach((group, index) => {
      const mask = position => takes.reduce((bits, take, screen) => bits + (position < take[index] ? 1 << screen : 0), 0);
      group[`take_${view}`] = Math.max(...takes.map(take => take[index]));
      group[`head_${view}`] = mask(0);
      group.items.forEach((item, position) => item.v.push(mask(position)));
    });
  }

  const counts = sections.map(section => ({ key: section.key, tone: toneOf(section), label: section.short, title: section.title, count: section.count, count_label: section.count_label }));
  const ems = Math.max(...counts.map(entry => textEms(entry.count_label)));
  const n = counts.length;
  const half = Math.ceil(n / 2);
  // Columns of the counts-only grid in landscape and portrait.
  const tiles = { full: [n > 4 ? half : n, Math.min(n, 2)], half_horizontal: [n, Math.min(n, 4)], half_vertical: [n > 3 ? 2 : 1, n > 3 ? 2 : 1], quadrant: [Math.min(n, 4), Math.min(n, 2)] };
  const figures = (cols, view) => ({
    grid: `grid--cols-${cols[0]} portrait:grid--cols-${cols[1]}`,
    value: PREFIXES.map((prefix, screen) => {
      const across = cols[screen % 2];
      const width = (WIDTH[view][screen] - GAP[screen] * (across - 1)) / across;
      const height = (HEIGHT[view][screen] - GAP[screen] * (Math.ceil(n / across) - 1)) / Math.ceil(n / across) - LABEL[view][screen];
      const size = VALUE_SIZES.filter(([, px]) => px * ems * 1.05 <= width && px * 1.1 <= height).pop() || VALUE_SIZES[0];
      return `${prefix}value--${size[0]}`;
    }).join(' '),
  });
  const offset = Number(source.trmnl?.user?.utc_offset) || 0;
  const needsYou = ranked.filter(item => item.tier < 6).length;
  const moreNeed = needsYou - (lead && lead.tier < 6 ? 1 : 0);
  return {
    status: 'ok', login, layout, grouping,
    // Sections that report a figure but returned nothing to list (every row
    // filtered out) fall back to the figures.
    show_list: layout !== 'counts' && ranked.length > 0,
    // Not when a section failed or a figure is only a lower bound: nothing found is not nothing there.
    all_clear: !errors.length && sections.every(section => section.count === 0 && !section.count_label.endsWith('+')),
    total: counts.reduce((sum, entry) => sum + entry.count, 0),
    listed: groups.reduce((sum, group) => sum + group.items.length, 0),
    // The lead: the single most pressing item, with what to do about it.
    next: lead ? {
      kind: lead.kind, tone: LEAD_TONES[lead.action] || 'blue', action: lead.action, needs_you: lead.tier < 6, reason: lead.reason,
      // The framework's multi-line clamp lets too much through on TRMNL X, so
      // the headline and the line under it are also cut to what their lines hold.
      title: shorten(lead.title, LEAD_TITLE), middle: shorten(lead.title, LEAD_MIDDLE), brief: shorten(lead.title, LEAD_BRIEF),
      where: `${lead.repo_full} #${lead.number}`, where_short: `${lead.repo} #${lead.number}`,
      // The figure beside the headline is the age the list is ordered by, as on the rows.
      open: lead.age, since: sort.startsWith('created') ? 'Open' : 'Updated',
      since_text: sort.startsWith('created') ? `open ${lead.age}` : lead.age === 'now' ? 'just now' : `${lead.age} ago`,
      notes: [lead.note, lead.comments ? `${lead.comments} comment${lead.comments === 1 ? '' : 's'}` : '', ...lead.labels].filter(Boolean),
      detail: shorten([lead.reason, lead.note, lead.comments ? `${lead.comments} comment${lead.comments === 1 ? '' : 's'}` : '', ...lead.labels].filter(Boolean).join(' · '), LEAD_DETAIL),
      // Short headlines can afford larger type.
      size: lead.title.length <= 16 ? 2 : lead.title.length <= 60 ? 1 : 0,
    } : null,
    solo: Boolean(lead) && !rest.length,
    needs_you: needsYou,
    needs_label: moreNeed ? `${moreNeed}${partial ? '+' : ''} more need${moreNeed === 1 && !partial ? 's' : ''} you` : needsYou ? 'The rest can wait' : 'Nothing is waiting on you',
    counts, groups, queue, space, cls, fit,
    tiles: Object.fromEntries(Object.keys(tiles).map(view => [view, figures(tiles[view], view)])),
    // Sections GitHub refused, such as a custom search it could not parse.
    warning: errors.length ? clean(String(errors[0].message || '')).slice(0, 120) : '',
    incomplete: errors.length > 0,
    // The inbox was fetched just before this transform ran.
    updated_at: `Updated ${clockTime(source.trmnl?.user?.time_zone_iana, offset, now)}`,
  };
}

// The priority rule. Lower tiers come first; within a tier the chosen order
// decides (most recently updated first unless the Order setting says
// otherwise). The three
// personal kinds take tiers 0 to 2 in the order of "What matters most":
//   assigned  asked of you by name: assigned to you
//   mine      your pull request is stuck and only you can move it (changes
//             requested, failing checks, conflicts) or is approved: merge it
//   reviews   someone is waiting on you: a person asked for your review
// and after them:
//   3  you were mentioned
//   4  someone else opened a pull request or an issue in a project you watch
//   5  can wait: drafts, and whatever a bot opened
//   6  not waiting on you: your pull requests in review, your own issues, custom searches
function plan(item, section, priority) {
  const who = item.author || 'Someone';
  const rank = kind => priority.indexOf(kind);
  // A second fact about a pull request someone else is waiting on.
  const aside = ['Checks failing', 'Conflicts', 'Approved', 'Changes requested'].includes(item.status) ? item.status : '';
  if (section === 'reviews') {
    if (item.draft) return { tier: 5, action: 'Review draft', reason: `${who} wants early eyes on a draft`, note: '' };
    if (item.bot) return { tier: 5, action: 'Review', reason: `Opened by ${who}`, note: aside };
    return { tier: rank('reviews'), action: 'Review', reason: `${who} is waiting for your review`, note: aside };
  }
  if (section === 'mine') {
    if (item.status === 'Changes requested') return { tier: rank('mine'), action: 'Make changes', reason: 'A reviewer asked for changes on your pull request', note: '' };
    if (item.status === 'Checks failing') return { tier: rank('mine'), action: 'Fix checks', reason: 'Checks are failing on your pull request', note: '' };
    if (item.status === 'Conflicts') return { tier: rank('mine'), action: 'Fix conflicts', reason: 'Your pull request conflicts with its base branch', note: '' };
    if (item.status === 'Approved') return { tier: rank('mine'), action: 'Merge', reason: 'Approved and ready to merge', note: '' };
    if (item.status === 'Draft') return { tier: 6, action: 'Draft', reason: 'Your draft pull request', note: '' };
    if (item.status === 'Checks running') return { tier: 6, action: 'Checks running', reason: 'Checks are running on your pull request', note: '' };
    return { tier: 6, action: 'In review', reason: 'Your pull request is waiting on a reviewer', note: '' };
  }
  if (section === 'assigned') return { tier: rank('assigned'), action: 'Assigned', reason: item.author && !item.own ? `Opened by ${item.author}` : 'Assigned to you', note: item.status };
  if (section === 'mentions') return { tier: 3, action: 'Reply', reason: 'You were mentioned', note: item.status };
  if (section === 'incoming') {
    if (item.bot || item.draft) return { tier: 5, action: 'New PR', reason: item.draft ? `${who} opened a draft` : `Opened by ${who}`, note: aside };
    return { tier: 4, action: 'New PR', reason: `${who} opened a pull request`, note: aside };
  }
  // An issue someone else opened in a repository you follow is news; your own is not.
  if (section === 'issues' && !item.own) return { tier: item.bot ? 5 : 4, action: 'New issue', reason: item.author ? `Opened by ${item.author}` : 'Opened in a project you watch', note: item.status };
  return { tier: 6, action: item.tag, reason: item.kind === 'pr' ? `Pull request by ${who}` : `Issue opened by ${who}`, note: item.status };
}

// An item found by several sections takes the most pressing reading of it.
// Your own pull request keeps its own wording, and climbs only when there is
// something for you to do. Assigning it to yourself does not make it urgent;
// being mentioned on it, or asked to review it, still counts.
function best(item, sections, priority) {
  const plans = sections.map(section => plan(item, section, priority));
  const lowest = list => [...list].sort((a, b) => a.tier - b.tier)[0];
  if (!sections.includes('mine')) return lowest(plans);
  const own = plans[sections.indexOf('mine')];
  if (own.tier < 6) return { ...own, tier: lowest(plans).tier };
  const asked = plans.filter((entry, index) => !['mine', 'assigned'].includes(sections[index]) && entry.tier < 6);
  return asked.length ? lowest(asked) : own;
}

// The order a custom search asks for, when it is one the transform can sort by.
function ownSort(query) {
  const match = /(?:^|\s)sort:(updated-desc|created-desc|created-asc|comments-desc)(?:\s|$)/.exec(String(query || ''));
  return match ? match[1] : '';
}

// A row as the board draws it. g is the state's glyph (an index into STATES)
// and level its weight: 2 broken, 1 the reader's move, 0 waiting on others.
// where sits in its own column in the full view; meta is a second line.
// A custom section takes the hue of what it holds; a mixed one stays black.
function toneOf(section) {
  if (TONES[section.key]) return TONES[section.key];
  const kinds = new Set(section.items.map(item => item.kind));
  return kinds.size === 1 ? (kinds.has('pr') ? 'green' : 'blue') : '';
}

function boardRow(item, details, grouping) {
  let key = item.kind === 'pr' ? 'open' : 'issue';
  const asked = (item.found || [item.section]).includes('reviews');
  if (item.status === 'Draft') key = 'draft';
  // What you were asked for comes before the state of someone else's pull request.
  else if (asked) key = 'review';
  else if (item.status === 'Changes requested') key = 'changes';
  else if (item.status === 'Checks failing') key = 'failing';
  else if (item.status === 'Conflicts') key = 'conflict';
  else if (item.status === 'Approved') key = 'approved';
  else if (item.status === 'Checks running') key = 'running';
  else if (item.status === 'Awaiting review') key = 'waiting';
  const g = STATES.findIndex(state => state.key === key);
  const state = STATES[g];
  // Without section headings a plain row says which section it came from.
  const word = grouping !== 'section' && ['open', 'issue'].includes(key) ? clean(item.tag).slice(0, 10).trim().toUpperCase() : state.word;
  const number = details.has('number') ? `#${item.number}` : '';
  const name = details.has('repo') && grouping !== 'repository' ? (details.has('owner') ? item.repo_full : item.repo) : '';
  const where = [name, number].filter(Boolean).join(' ');
  const extras = [];
  if (details.has('author') && item.author) extras.push(item.author);
  if (details.has('comments') && item.comments) extras.push(`${item.comments} comment${item.comments === 1 ? '' : 's'}`);
  if (details.has('labels')) extras.push(...item.labels);
  const meta = extras.join(' · ');
  return { g, level: state.level, word, where, title: item.title, meta, line: [where, meta].filter(Boolean).join(' · '), age: details.has('age') ? item.age : '', fresh: item.fresh };
}

function chosenDetails(value) {
  // A multi-select arrives as an array; a comma-separated string covers the
  // preview and any runtime that flattens it. Nothing chosen means the default.
  const list = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).map(entry => String(entry).trim().toLowerCase()).filter(Boolean);
  if (list.includes('none')) return new Set();
  const known = list.filter(entry => DETAILS.includes(entry));
  return new Set(known.length ? known : DEFAULT_DETAILS);
}

function toItem(node, section, { now, sort, highlight }) {
  const pull = node.__typename === 'PullRequest';
  const repoFull = String(node.repository.nameWithOwner);
  const updated = Date.parse(node.updatedAt) || 0;
  const created = Date.parse(node.createdAt) || 0;
  const checks = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state || '';
  // One status per pull request: the first of these that applies.
  let status = '';
  let attention = false;
  if (pull) {
    if (node.isDraft) status = 'Draft';
    else if (node.reviewDecision === 'CHANGES_REQUESTED') { status = 'Changes requested'; attention = true; }
    else if (checks === 'FAILURE' || checks === 'ERROR') { status = 'Checks failing'; attention = true; }
    else if (node.mergeable === 'CONFLICTING') { status = 'Conflicts'; attention = true; }
    else if (node.reviewDecision === 'APPROVED') { status = 'Approved'; attention = true; }
    else if (checks === 'PENDING' || checks === 'EXPECTED') status = 'Checks running';
    else if (node.reviewDecision === 'REVIEW_REQUIRED' && section.key === 'mine') status = 'Awaiting review';
  }
  return {
    id: `${repoFull}#${node.number}`, kind: pull ? 'pr' : 'issue', title: clean(String(node.title || '')) || `#${node.number}`,
    repo_full: repoFull, repo: repoFull.split('/')[1] || repoFull, number: Number(node.number) || 0,
    author: String(node.author?.login || '').replace(/\[bot\]$/, ''), draft: pull && Boolean(node.isDraft), status, attention, pending: pull && node.reviewDecision === 'REVIEW_REQUIRED',
    updated, created, comments: Number(node.comments?.totalCount) || 0,
    labels: (node.labels?.nodes || []).map(label => clean(String(label?.name || ''))).filter(Boolean).slice(0, 2),
    age: age(now - (sort.startsWith('created') ? created : updated)), open: age(now - created),
    section: section.key, bot: node.author?.__typename === 'Bot' || /\[bot\]$/.test(String(node.author?.login || '')),
    fresh: highlight > 0 && now - updated <= highlight,
  };
}

// A search that names neither issues nor pull requests is sent as two
// (<key> for issues, <key>_prs for pull requests); this puts them back together.
// The joined rows are sorted again once they have become items.
function joinHalves(data) {
  const joined = { ...data };
  for (const { key } of SECTIONS) {
    const first = data[key];
    const second = data[`${key}_prs`];
    if (!second || !Array.isArray(second.nodes)) continue;
    const nodes = [...(Array.isArray(first?.nodes) ? first.nodes : []), ...second.nodes];
    joined[key] = { issueCount: (Number(first?.issueCount) || 0) + (Number(second.issueCount) || 0), nodes, joined: true };
  }
  return joined;
}

// Cuts text at a word where it can, marking the cut as the framework's clamp does.
function shorten(text, most) {
  const chars = Array.from(text);
  if (chars.length <= most) return text;
  // One character past the cut shows whether the cut falls between words.
  const cut = chars.slice(0, most - 2).join('');
  const space = cut.lastIndexOf(' ');
  const kept = space > most / 2 ? cut.slice(0, space) : chars.slice(0, most - 3).join('');
  return `${kept.replace(/[\s.,;:·-]+$/, '')}...`;
}

function comparator(sort) {
  if (sort === 'created-desc') return (a, b) => b.created - a.created;
  if (sort === 'created-asc') return (a, b) => a.created - b.created;
  if (sort === 'comments-desc') return (a, b) => b.comments - a.comments || b.updated - a.updated;
  return (a, b) => b.updated - a.updated;
}

// Counts past 999 abbreviate, rounding down so the figure never overstates.
function compact(count) {
  if (count < 1000) return String(count);
  if (count < 10000) return `${Math.floor(count / 100) / 10}K`.replace('.0K', 'K');
  if (count < 1000000) return `${Math.floor(count / 1000)}K`;
  return `${Math.floor(count / 100000) / 10}M`.replace('.0M', 'M');
}

// Width in ems: Inter's tabular digits are 0.645em, punctuation 0.27em.
function textEms(text) { return Array.from(text).reduce((total, char) => total + (/\d/.test(char) ? 0.645 : /[.,]/.test(char) ? 0.27 : 0.7), 0); }

// The narrowest framework width, in its units of 4 px, that holds `px`.
function column(px, most) {
  return Math.min(most, WIDTHS.find(width => width * 4 >= px) || most);
}

// Splits `room` rows between groups of the given sizes.
function share(sizes, room) {
  const takes = sizes.map(() => 0);
  let left = Math.max(0, room);
  let open = sizes.map((size, index) => index).filter(index => sizes[index] > 0);
  while (left > 0 && open.length) {
    const each = Math.max(1, Math.floor(left / open.length));
    for (const index of open) {
      if (left <= 0) break;
      const add = Math.min(each, sizes[index] - takes[index], left);
      takes[index] += add; left -= add;
    }
    open = open.filter(index => takes[index] < sizes[index]);
  }
  return takes;
}

function age(elapsed) {
  const minutes = Math.max(0, Math.floor(elapsed / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

// E-ink fonts cannot draw emoji, and titles should sit on one line.
function clean(text) {
  return text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/\s+/g, ' ').trim();
}

function clockTime(timeZone, offsetSeconds, now) {
  if (timeZone && typeof Intl !== 'undefined') {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(now));
    } catch (error) { /* Fall back to the offset. */ }
  }
  const local = new Date(now + offsetSeconds * 1000);
  return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
}
