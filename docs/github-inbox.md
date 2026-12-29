# GitHub Inbox: status and decisions

## Status

25 December 2026: built offline in [`apps/github-inbox`](../apps/github-inbox/README.md). Settings, polling request, transform, four views, synthetic fixtures, 27 tests, review cases and screenshots are in place. The recipe's request was run against a real account with `scripts/fetch-inbox.js` (HTTP 200, every section answered; a bad token returns 401 "Bad credentials"). `pnpm check`, `pnpm test` and `pnpm build` pass, and the curated review captures all 240 screens with no layout failures. No review baselines are recorded yet, and nothing has been imported into TRMNL. The same day the recipe moved from a required token to GitHub sign-in with an optional token; sign-in is untested until the GitHub App below exists.

| Step | State |
| --- | --- |
| 1. Workspace, request, transform, views, fixtures, tests | Done |
| 2. Register the GitHub App (steps below) | Done 26 December 2026: github.com/apps/trmnl-github-inbox, public, read-only, webhook off, expiring tokens on |
| 2b. Private plugin on TRMNL, client ID and secret entered, app installed, GitHub connected, first refresh | Plugin 586571 created 25 December 2026 with `pnpm --filter @trmnl/github-inbox upload`; done 26 December 2026: credentials saved, app installed on the author's personal account, GitHub connected, first live refresh correct |
| 3. Confirm the TRMNL-side assumptions below | Done 28 December 2026, except revoking a real sign-in (a rejected token was tested) and item 10 |
| 4. Record review baselines once the layouts are approved | Not started |
| 5. Icon, listing copy, privacy policy | Done 28 December 2026: `assets/`, `docs/listing.md` and `PRIVACY.md` in the app |
| 6. Listing preview | Decided 29 December 2026: 586571 stays the author's own inbox, token included, and is submitted as it is. Its latest screen becomes the public preview, private repository titles included; the author is fine with that |
| 7. Merge, turn on "Share OAuth credentials with recipe installers", ask trmy, submit | Ask the author first. The About links need the app folder on `main` |

## Why another GitHub recipe

Existing recipes each cover one slice: pull requests for chosen repositories, review requests (currently degraded), notifications, issues, commit graphs. None combine "what is waiting for me" across review requests, my own pull requests and assignments with a status per pull request, and none let the installer choose sections, scope and layout to this degree.

## Decisions

- **Search, not notifications.** GitHub's notifications API needs a classic token and reflects read state, which changes as soon as mail is opened. Search states what is true now: this pull request still wants your review.
- **One GraphQL request.** Up to sixteen aliased searches (six built-in sections and four custom ones, with a search that names neither issues nor pull requests sent as two) in one `POST`, one rate-limit point, and pull request status (review decision, checks, conflicts) arrives with the list. REST would need a call per pull request.
- **Sign in with a GitHub App; a token is optional.** Signing in is one button, where a fine-grained token means choosing repositories, four permissions and an expiry, and doing it again when it expires. A GitHub App is used rather than an OAuth App because an OAuth App can only ask for the `repo` scope, which is read and write on every private repository; a GitHub App asks for read-only access and sees only the accounts it is installed on. The price is one extra step: the installer installs the app on their account or organisation. The token field remains for people whose organisation will not install the app, and takes precedence when filled in.
- **The query is built in Liquid.** The transform runs after the poll, so the request body has to be assembled from the settings in `polling_body`.
- **Custom sections** (two at first, four since 27 December 2026). Any GitHub search with a title covers what the built-in sections do not: good first issues, dependency updates, a team's label.
- **No item leads; sections do** (28 December 2026). Until then the top third of the screen printed the single most pressing item large, chosen by a ranking of who was waiting on whom. In use it claimed an importance the item rarely had and took the space of five or six rows. Now every view, small ones included, draws the sections in the chosen order with the most recently updated items first. The ranking, the lead's wording and the separate queue of the small views went with it. An install saved with the old "Lead and list" layout gets the list.
- **Assigned work comes first, latest on top.** The point is to follow assigned work and one's own projects, with reviews third, so "What comes first" orders the three personal sections (assigned first by default), each section lists the most recently updated first, recent activity is marked for a day by default, and a section lists other people's pull requests in your repositories (27 December 2026).
- **Projects are watched separately from personal work.** "Repositories" narrows everything, which made it impossible to follow a few projects and still see assigned work everywhere. "Projects to watch" scopes only open issues and incoming pull requests; both are on by default (27 December 2026).
- **Sections can be renamed, reordered and scoped one at a time, and there are four custom searches** (27 December 2026). Every one of these settings is optional, so the form is long but a new install fills in nothing. Section order only moves the groups and counts: an item found by two sections is still listed under the first of them in the usual order. A section's own repository list replaces the shared one rather than adding to it; a star means everywhere for the personal sections and is ignored for open issues and incoming pull requests, which would otherwise search all of GitHub. The request body was rendered in TRMNL's Ruby Liquid and the local one for seven cases with identical results.
- **Checked live after these changes** (27 December 2026): uploaded to 586571, the existing install picked up the new settings (Open issues and Mark recent activity were switched to the new defaults by hand, since an install keeps the values it saved), and a forced refresh drew assigned work first. Sign-in sees only accounts the GitHub App is installed on, so work in another owner's repositories is missing until the app is installed there or a token is used.
- **Reviewed by three other model passes** (27 December 2026): the fixes included a failed section no longer reading as "All clear", JSON escaping that also holds in TRMNL's Ruby Liquid, a `+` on figures worked out from a partial page, and review rows keeping the REVIEW state. GitHub was checked directly: several `repo:` and `user:` qualifiers add together.
- **A script fits each view to its screen.** TRMNL lists 68 device models in 37 screen shapes; fixed allowances measured for TRMNL OG and X cut rows off on shorter large screens and wasted space on taller ones. The transform sends more rows than fit and a list of arrangements, and the script in `shared.liquid` shows what the real view holds (26 December 2026). The framework's overflow engine was not used: alone it let one long group take the whole screen, and its columns cost too much height. See "Fitting" in the app README.
- **Big screens step up the framework's type scale.** TRMNL Frame draws 2560×1440 px with the type of an 800×480 screen, which left the inbox in the top third of the display. The fitting script now detects a screen that much larger than its type and moves every size up, with larger rows for the board (27 December 2026). It uses only framework classes, and it measures the screen's own label so it stands down if TRMNL scales the Frame later. The title bar is the framework's and stays small.
- **One accent per kind of colour screen** (27 December 2026). A first version gave every section its own hue; on TRMNL Frame that was four coloured stripes of equal weight, with white words on the two inks that carry them worst. TRMNL's model list has three real families (three or four inks, six or seven inks, full colour), and each now uses only what helps: yellow for the section headings (until 28 December 2026, for the lead), red for broken, green for approved, black for the rest, and a deep blue in place of yellow on full-colour screens. The table and contrast figures are in the app README. Audited on every palette, light and dark.
- **Private repositories owned by somebody else need a classic token** (27 December 2026). The GitHub App only sees accounts it is installed on, and a fine-grained token covers one owner and not repositories you are a collaborator on. Asking another owner to install the app is not always possible, so the token is now the first field and explains which case needs what, including that the scope can write.
- **Pasted repository names are tidied**: web and SSH addresses, `repo:`/`user:`/`org:` prefixes, semicolons, line breaks and capitals are all accepted.
- **TRMNL's pre-check (trmy), 29 December 2026.** It asked for five changes before submission, all made: the account name no longer pushes the time off the title bar, section names in the counts layout may take two lines, the X landscape quadrant shows counts in fewer, larger columns, the form's fields are grouped, and yes and no settings are checkboxes (the old saved words are still understood). The pull request review the same day added: hidden drafts left out by the search, a valid request when every section is off, and a warning about a failed section on narrow portrait screens. The script also fits the view again when a font arrives late, which had now and then cut the last row off on a busy machine.
- **Counts are GitHub's totals; the list is the first 20 per section.** "Only those needing action" filters those 20, so its count gains a `+` when the section has more.

## Registering the GitHub App

At github.com/settings/apps/new, under the author's account. The form can be pre-filled with URL parameters (`name`, `url`, `callback_urls[]`, `webhook_active=false`, `pull_requests=read` and so on); `public=true` was ignored, so choose "Any account" by hand. The client secret is created on the app's separate Credentials page. TRMNL's OAuth dialog offers a "GitHub (User OAuth)" preset with the same two URLs, PKCE on and the scopes `read:user user:email`; the recipe keeps its own settings. Details checked against GitHub's documentation on 25 December 2026 unless marked otherwise.

| Field | Value |
| --- | --- |
| Name | TRMNL GitHub Inbox (must be unique on GitHub) |
| Homepage URL | The recipe's page in this repository |
| Callback URL | `https://trmnl.com/plugin_settings/private_plugin/oauth/redirect` (the URL AdMob Earnings uses; confirm it against what TRMNL shows) |
| Expire user authorization tokens | Leave on. Tokens last 8 hours with a 6-month refresh token. From 5 January 2027 new apps cannot turn this off |
| Request user authorization (OAuth) during installation | Off: TRMNL starts the sign-in itself |
| Webhook | Deselect Active; the recipe needs no events |
| Repository permissions | Read-only: Pull requests, Issues, Metadata, Commit statuses, Checks (from memory, not rechecked; without the last two a pull request shows no check status) |
| Where can this app be installed | Any account, or nobody else can use the recipe |

Then generate a client secret, and enter the client ID and secret in the plugin's OAuth settings on TRMNL; never commit them. Install the app on your own account and each organisation whose private repositories should appear. Before publishing, turn on "Share OAuth credentials with recipe installers", which AdMob Earnings missed at launch.

`settings.yml` sets `oauth_scopes: offline_access`: GitHub Apps take their access from the permissions above, and GitHub's documentation lists that as the only scope value they accept.

## To confirm on TRMNL

None of these can be tested locally. Confirmed on 26 December 2026: 1 (sign-in completes), 3 (see below), 4 (public repositories elsewhere do appear), 7 (the body renders the same) and 11. Confirmed on 28 December 2026: 5, 6, 8 and 9. Item 10 is still open.

1. **Sign-in completes.** GitHub's token endpoint may answer form-encoded rather than JSON unless asked otherwise; Google's worked for AdMob Earnings, GitHub's is untried.
2. **The connection survives 8 hours.** Confirmed 27 December 2026. GitHub replaces the refresh token every time it is used, so TRMNL has to store the new one. If the screen asks to reconnect a day later, this is why.
3. **Searches without a type work with a sign-in.** GitHub's REST search rejects GitHub App user tokens unless the search says `is:issue` or `is:pull-request`. "Assigned to you" set to both, and Mentions, send neither. **Confirmed: GraphQL returns nothing, without an error, for such a search.** The request body therefore sends any search that names no type twice, as `<key>` with `is:issue` and `<key>_prs` with `is:pr`, and the transform joins the halves and sorts them again.
4. **Public repositories elsewhere.** Whether a review request on a public repository where the app is not installed appears. GitHub's documentation does not say.
5. `oauth_access_token` is blank before GitHub is connected, so the empty polling URL holds. **Confirmed** on a new plugin with nothing connected: it drew "Connect GitHub". The GitHub App was not set up on that copy, so an installer who has the connect button but has not used it is still to be seen.
6. A `password` field's value is available to Liquid in `polling_headers` and `polling_url`. **Confirmed.**
7. `for` loops, `continue` and `url_decode` in `polling_body` render the same as in the local preview. Compare the request TRMNL sends with `scripts/fetch-inbox.js`.
8. An empty polling URL (not connected, no token) is skipped rather than logged as an error; AdMob Earnings relies on the same behaviour. **Confirmed**: no error was logged.
9. A non-2xx answer (401, 403) reaches the transform, so the "Reconnect GitHub" screen appears. If TRMNL keeps the previous data instead, the screen simply goes stale. **Confirmed for 401** with a made-up token: "Reconnect GitHub" was drawn, and TRMNL marked the plugin degraded on its settings page and says refreshes stop if it goes on.
10. The value of a multi-select field (`details`): the transform accepts an array or a comma-separated string.
11. GitHub requires a `User-Agent`; the request sets one explicitly in case TRMNL's is refused.

## Known limits

- Hidden drafts are left out by the search itself for the built-in sections. A custom search runs as written, so its drafts are removed from the first 20 results and a longer section shows an approximate count (`~`).
- A small view shows the first few sections with their latest two or more items each; the sections after them are not mentioned.
- An item in two sections is drawn in the first one.
- Screens under 600 px on their long side (Playdate, Zectrix Note 4) are too small for the framework's own title bar, and parts are cut off there.
- Ten newer models (Inky Impression 4.0 among them) have no size in framework 3.4.0's stylesheet, and TRMNL's markup editor draws them at 800×480 whatever their real size. The fitting follows whatever size the view is given.
- If the fitting script does not run, the markup falls back to the row allowances measured for TRMNL OG and X.
- A classic token's `repo` scope also grants write access, and GitHub offers no read-only equivalent that reaches repositories you only collaborate on. The field description says so.
- Colour has been checked only in the framework's simulated ink tones, not on a physical colour panel.

## Uploading a second copy

`src/settings.yml` carries `id: 586571`, so an upload without `TRMNL_PLUGIN_ID` aims at that plugin instead of creating one. To create a copy, stage the files elsewhere without the `id` line. An empty test copy, 592485, was made this way on 28 December 2026 for the new-installer checks and can be deleted.
