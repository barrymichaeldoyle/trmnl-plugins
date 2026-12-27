# GitHub Inbox

A TRMNL recipe that answers one question from across the room: is anything waiting for me on GitHub? It leads with the one item that most needs you, printed large, and lists the rest as a status board beneath it, and almost everything about it is a setting.

![Full view](docs/screenshots/full.png)

Installers sign in with GitHub through a read-only GitHub App; a personal access token is an optional alternative. There is no hosted service. TRMNL sends one GraphQL request to GitHub, and a transform turns the answer into a lead, a board of rows and counts.

**Status:** built and tested offline, and the request has been run against a real account with a token. The GitHub App (github.com/apps/trmnl-github-inbox) is registered and the recipe is private plugin 586571 on TRMNL; sign-in is connected and the first live refresh was correct. See [docs/github-inbox.md](../../docs/github-inbox.md) for status, decisions and what still needs checking on TRMNL.

## Settings

| Setting | Choices | Default |
| --- | --- | --- |
| GitHub connection | Sign in with GitHub (TRMNL's connect button, above the fields) | Needed unless a token is given |
| Personal access token | Only for private repositories that belong to someone else and whose owner has not installed the app. A classic token with `repo` reads everything you can see, including repositories another person shares with you, but the scope also allows writing. A read-only fine-grained token (Pull requests, Issues, Metadata, Commit statuses) covers one owner and not repositories you only collaborate on. Used in place of the connection | Empty |
| Repositories | `owner/repo`, an owner or organisation, `-owner/repo` to leave one out; comma separated | Everything you can see |
| Projects to watch | Repositories or owners whose open issues and incoming pull requests you follow; does not narrow the other sections | The repositories above, or your own |
| What matters most | Assigned to you first, review requests first, or your pull requests first: the order of those three sections and of the lead | Assigned to you first |
| Section order | The order sections are drawn in: `reviews`, `mine`, `assigned`, `mentions`, `issues`, `incoming`, `custom 1` to `custom 4`, or your own titles, comma separated; capitals, spaces and hyphens do not matter. A custom section named here lists its items even when another section also finds them. The rest follow as usual; the lead is not affected | Follows "What matters most" |
| Each built-in section: title | Your own name for the section | Its usual name |
| Each built-in section: where | A repository list for that section alone, in place of Repositories (or of Projects to watch, for open issues and incoming pull requests); `*` means everywhere for the four personal sections | The shared list |
| Review requests | You and your teams, only you directly, off | You and your teams |
| Your pull requests | All, only those needing action, off | All |
| Assigned to you | Issues and pull requests, issues only, pull requests only, off | Both |
| Mentions | Off, on | Off |
| Open issues | On, off: every open issue in the projects you watch; one somebody else opened counts as news | On |
| Incoming pull requests | On, off: other people's open pull requests in the projects you watch | On |
| Custom section (four of them) | A title and any GitHub issue and pull request search | None |
| Extra filters | Search qualifiers added to every built-in section, such as `-author:app/dependabot` | None |
| Draft pull requests | Show, hide | Show |
| Order | Recently updated, newest, oldest, most discussed | Recently updated |
| Layout | Lead and list, list only, counts only | Lead and list |
| Group the list by | Section, repository, no grouping | Section |
| Details on each row | Any of status, repository, owner, number, author, age, comment count, labels (the last three add a second line); or titles only | Status, repository, age |
| Items per group | 1 to 40 | Fill the screen, shared between groups |
| Mark recent activity | Last 24 hours, 4 hours, hour, off (the age is printed in reverse) | Last 24 hours |
| Appearance | Light, dark | Light |

A pull request's status is the first of: Draft, Changes requested, Checks failing, Conflicts, Approved, Checks running and, for your own, Awaiting review. "Needing action" keeps your pull requests with changes requested, failing checks, conflicts or an approval.

| | |
| --- | --- |
| ![Seven sections on TRMNL X](docs/screenshots/full-busy-x.png) | ![List only, by repository, every detail](docs/screenshots/full-by-repository.png) |
| ![Counts only](docs/screenshots/full-counts.png) | ![One item, dark](docs/screenshots/full-dark.png) |
| ![Colour, on TRMNL Frame](docs/screenshots/full-colour.png) | ![Changes requested, black, white and red](docs/screenshots/full-red.png) |
| ![List only](docs/screenshots/full-list.png) | ![Nothing waiting](docs/screenshots/full-clear.png) |

## Develop

```sh
pnpm dev:github            # preview at http://127.0.0.1:4567 with every fixture
pnpm review:github         # responsive cases × 24 screens, contact sheets in dist/review/responsive
pnpm review:github:check   # every case: layouts, statuses, dark, setup
pnpm screenshots:github    # regenerate docs/screenshots from docs/screenshots.json
pnpm build:github          # dist/github-inbox.zip for TRMNL's importer
```

`pnpm check`, `pnpm test` and `pnpm build` at the root cover this app too. Nothing in local development calls GitHub except the recorder below.

```sh
GITHUB_TOKEN=$(gh auth token) pnpm --filter @trmnl/github-inbox fetch   # the recipe's real request, saved to .cache/
pnpm --filter @trmnl/github-inbox fixtures                              # rewrite the synthetic fixtures
pnpm --filter @trmnl/github-inbox audit                                 # every view on every TRMNL screen shape, both orientations
pnpm --filter @trmnl/github-inbox measure                               # remeasure rows per screen (CAPACITY)
```

A recorded response names private repositories and titles, so it stays in the ignored `.cache/`. Committed fixtures are synthetic: an invented user and invented repositories.

## How it works

- **Request** (`src/settings.yml`): one `POST` to `https://api.github.com/graphql`. The Liquid body builds one search per section that is switched on (`review-requested:@me`, `author:@me`, `assignee:@me`, `mentions:@me` and so on), adds the repository scope, `archived:false`, the extra filters and the order, and sends them as aliased `search` fields with the first 20 results each. Custom searches run exactly as written. It is signed with the personal access token when one is given and otherwise with the GitHub connection's `oauth_access_token`. With neither, the polling URL renders empty, so TRMNL has nothing to call. The whole request costs one point of GitHub's 5,000 an hour.
- **Transform** (`src/transform.js`): turns each result into a row with one state (changes requested, checks failing, conflicts, approved, review wanted, checks running, awaiting review, draft, open, issue), draws an item once, in the first section that lists it, while keeping what every section said about it, and ranks everything (`plan`): first the three personal kinds in the order of "What matters most" (assigned to you; your own pull requests that are stuck or approved; a person's review request), then mentions, what other people opened in the projects you watch (pull requests and issues), what can wait (drafts and bots), and last what is waiting on others. Your own pull request keeps its own wording and only climbs when it needs you, however it was found. Within a rank the Order setting decides, most recently updated first by default. The first item becomes the lead, with the age the list is ordered by beside it; the rest fill the board (grouped and ordered as the settings say) and, for the two small views, a queue in priority order. Counts abbreviate (1.2K) and take the largest size that fits. Failures become a `status` the views explain, never a thrown error, which would freeze the previous screen.
- **Fitting** (the script in `src/shared.liquid`): TRMNL draws one recipe on dozens of screens, from 600×400 to 1371×1028 CSS px, in either orientation and in four view sizes, and framework classes cannot ask how tall a view is. So the markup carries more rows than a small screen holds (up to `EMIT_LIMIT` on the board and `QUEUE_LIMIT` in the queue) together with a list of arrangements (`fit` in the transform's output: type size, one or two columns, state spelt out or drawn as a glyph), and the script measures the view it is drawn in. It fits the lead first (on a screen too small for it the line under the headline goes, then the "open" figure, then lines of the headline, then the type steps down), then keeps the arrangement that shows the most rows without one running off the bottom, preferring larger type, then a spelt-out state, then two rows to a line. Rows leave a round at a time, one from each group, so a long section cannot crowd out the others; where the headings of every group would leave room for little else, the last groups give way so the first can show more. Count figures take the largest size that fits their column and the view. After the framework's own pass it checks once more and drops a row that no longer fits. It also cuts text of several lines itself: the framework's count of lines goes wrong on any screen it scales (a pixel ratio other than 1, which is most of them).
- **Big screens** (same script): TRMNL Frame is 2560×1440 px at the type sizes of an 800×480 screen, so an unscaled view sits small in a corner. Where the screen is at least 2.2 times an 800×480 one in both directions, measured against its own label size, every size in the view moves up the framework's scale (labels, titles, figures, images, padding and gaps, in `enlarge`), and the board chooses from larger rows (`fit.<view>.big`, from `BIG` in the transform): the largest size that shows `enough` rows wins, in whichever of its arrangements shows the most, unless the next size down shows every row one to a line. At those sizes the framework's one-line clamp lets text run on, so the script cuts single lines too, and again after the framework's pass. If TRMNL later scales the Frame itself, the label grows and this mode switches itself off.
- **Colour** (`paint` in the same script): TRMNL marks a colour screen with a class such as `screen--color-6a`, and `INKS` gives each kind one accent, for the next thing to do, and nothing else. Red says broken, a small green tile says approved, and the rest stays black on white with headings as tabs on a line (`fitTab`) so they do not compete.

  | Screens | Lead | Broken | Approved |
  | --- | --- | --- | --- |
  | Six and seven inks (TRMNL Frame, reTerminal E1002 and E1004, Inky Impression, Inkplate 6COLOR and 13SPECTRA) | Yellow | Red | Green |
  | Black, white, red and yellow (TRMNL OG BWRY, Waveshare 7.5, Zectrix Note 4C) | Yellow | Red | Black |
  | Black, white and yellow | Yellow | Black | Black |
  | Black, white and red (Waveshare 7.5) | Black, red label | Red | Black |
  | Full colour (tablets, monitors, Raspberry Pi touch, colour e-readers) | Deep blue | Red | Green |

  In the framework's simulated inks, black on yellow is about 15:1, paper on red 5.6:1, paper on green 3.2:1 and paper on blue 3:1, which is why blue is unused on panels and green never carries a sentence. Backlit screens glare in yellow, so they get blue instead. Without a lead, the accent marks the first heading or the first count above zero. Black and white screens are left alone apart from icons, which are flipped when the device is in dark mode. Screens with a TRMNL theme keep the theme's own colours.
- **Before the script runs** the markup shows what the transform worked out for the two TRMNL models: lines of rows per view (`CAPACITY`, measured by `scripts/measure-rows.js`, less `MARGIN`) shared between groups, as a bitmask per row that `shared.liquid` turns into responsive display classes. This is only a fallback; the script replaces it. The framework's overflow columns are not used: their fixed gaps and repeated headings cost a third of the space under the lead.
- **Views** (`src/*.liquid`): framework classes only. Full: the lead, then black bands per group with rows of state, repository, title and age. Half vertical: the same in one column with the repository under each title. Half horizontal: the lead beside the queue. Quadrant: the lead, one line of totals and as much of the queue as fits. A lone item fills the view; nothing waiting is an "All clear" screen. The transform also caps the lead's headline by length (`LEAD_TITLE`, `LEAD_MIDDLE`, `LEAD_BRIEF`) so the markup stays bounded if the script does not run.

If the markup or type size of a row, heading or lead changes, or the fitting script does, run `audit`: it draws every review case in all four views on every screen shape TRMNL lists (`scripts/devices.json`, from trmnl.com/api/models), in both orientations, and fails if anything is cut off. Then run `measure` and update `CAPACITY` and `HEADING` for the fallback.

The audit takes options, each as its own argument: `devices=frame,og_png`, `cases=inbox,busy`, `shots=yes` (images in `dist/audit`), `palettes=color-6a,color-3bwr`, `ink=yes` (the muted tones a real colour panel prints) and `dark=yes` (the device's own dark mode). After changing colours, look at the images: the audit only finds text that is cut off.

## Fixtures

| Fixture | Covers |
| --- | --- |
| `inbox` | A working day: five sections, fourteen items |
| `busy` | Eight sections, long lists, long names, four-figure counts |
| `quiet` | One review request |
| `clear` | Nothing waiting |
| `no-sections` | Every section switched off |
| `no-token` | Before GitHub is connected |
| `error-auth`, `error-rate`, `error-access` | GitHub's bodies for a rejected sign-in or token, the rate limit and missing access |
