# GitHub Inbox for TRMNL: privacy policy

Last updated: 28 December 2026

GitHub Inbox for TRMNL ("the recipe") is an independent TRMNL plugin by Barry Michael Doyle. It shows the pull requests and issues waiting for you on your TRMNL display. It is not affiliated with or endorsed by GitHub.

## What the recipe accesses

When you sign in, you authorise the TRMNL GitHub Inbox app on GitHub. The app has read-only access to pull requests, issues, commit statuses, checks and repository metadata. It reaches private repositories only on accounts and organisations where the app is installed.

On each refresh the recipe sends GitHub one request, containing the searches your settings describe. It reads:

- your GitHub username and how much of your GitHub request allowance is left;
- for each matching pull request or issue: title, number, repository, author, labels, number of comments, and when it was created and last updated;
- for pull requests also: draft state, review decision, whether it conflicts, and whether its checks pass;
- how many items match each search.

It does not request code, file changes, descriptions or the text of comments, and it changes nothing on GitHub.

## If you use a personal access token

A token is optional and is used in place of the sign-in. It can do whatever you allowed when you created it: GitHub's classic `repo` scope covers every repository you can see and also allows writing. The recipe makes the same read-only request with it, but TRMNL stores the token, so prefer the sign-in where it is enough, and give a token an expiry date.

## Where data goes

The recipe has no server of its own. TRMNL runs it: TRMNL stores your sign-in or token and your settings, calls GitHub on your behalf on the schedule you choose, and turns the answer into the image shown on your device. The author of the recipe never receives your sign-in, your token or anything read from GitHub.

Your data is used only to draw your own screen. It is not sold, shared with third parties, or used for advertising. TRMNL's own handling of plugin data is described in [TRMNL's privacy policy](https://trmnl.com/privacy).

Titles from private repositories can appear on your display, where anyone in the room can read them. The "Repositories" setting leaves repositories out, and adding `is:public` to "Extra filters" keeps the built-in sections to public ones.

## Removing access

- Remove the plugin, or disconnect GitHub in its TRMNL settings.
- Revoke the sign-in at [github.com/settings/apps/authorizations](https://github.com/settings/apps/authorizations).
- Uninstall the app from an account at [github.com/settings/installations](https://github.com/settings/installations).
- Delete a token at [github.com/settings/tokens](https://github.com/settings/tokens).

Once access is revoked, the recipe can no longer read from your GitHub account.

## Contact

Questions: barry@barrymichaeldoyle.com, or open an issue at <https://github.com/barrymichaeldoyle/trmnl-plugins/issues>.
