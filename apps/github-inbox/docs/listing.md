# GitHub Inbox publication copy

Drafted 28 December 2026. Not submitted. Status and open steps are in [the plan](../../../docs/github-inbox.md). The name, short description, author bio and Overview are in `src/settings.yml`; the Overview is the second and third paragraphs of the bio, because TRMNL's GitHub Sync drops a top-level `recipe_overview`.

## Name and short description

**Recipe name:** GitHub Inbox

**TRMNL short description:** What is waiting for you on GitHub

**Expanded summary for sharing:** The issues and pull requests waiting for you, on your TRMNL. Assigned work first, then your own pull requests with their review and check status, review requests, and whatever else you follow. Sign in with GitHub, read-only; every section can be renamed, reordered, limited or switched off.

**Categories:** `programming,productivity`

## Listing icon

[icon.png](../assets/icon.png) is 512×512: two branches joining above a cream in-tray, on the deep navy the AdMob Earnings icon uses. A [128×128 PNG](../assets/icon-128.png) and the [SVG source](../assets/icon.svg) sit beside it; re-render both PNGs after editing the SVG. It avoids GitHub's logo and the Octocat, which GitHub's logo policy keeps out of other products' icons. The title-bar icon on the device is a black and white tray.

## Preview image

TRMNL uses the latest screen the submitted plugin drew as the listing's preview, or the one chosen with "Generate marketplace preview" ([help article](https://help.trmnl.com/en/articles/12772238-demo-data-for-publishing-plugins), read 28 December 2026). The values typed into the form are not shown to installers, but the screen is. The submitted plugin (586571) must therefore never draw private work:

- no personal access token, only the GitHub sign-in;
- "Extra filters" set to `is:public`, which applies to every built-in section;
- no custom searches unless they also say `is:public`.

Look at the preview itself before submitting. The author's own inbox runs in a separate private plugin.

## Screenshots

Generated from `docs/screenshots.json` with `pnpm --filter @trmnl/github-inbox screenshots`, using invented repositories and people.

## Privacy

[PRIVACY.md](../PRIVACY.md), linked from the README.
