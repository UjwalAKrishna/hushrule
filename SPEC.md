# hushrule specification

## Problem

Developers use request-rules extensions to change headers, redirect scripts and block calls while they work. Those
extensions need access to every site, and the popular ones also talk to a vendor server for accounts, sync, sharing or
analytics. A user cannot tell which requests are necessary. hushrule does the same local job with no server at all, and
sets the browser's own controls so that this can be checked instead of trusted.

## Scope of version 1

Manifest V3 extension for Chrome, Edge and Firefox.

- **Profiles.** Named lists of rules. One profile is active at a time. A global pause switches everything off.
- **Rules.** Each has a name, an on/off switch, a URL match, optional sites and optional resource types.
  - `headers`: set, append or remove request and response headers
  - `redirect`: to a fixed URL, or to a pattern with `\1` captures when the match is a regular expression
  - `block`
  - `delay`: hold a page's `fetch` and `XMLHttpRequest` calls for up to 60 seconds
  - `mock`: answer a page's `fetch` and `XMLHttpRequest` calls with a fixed status, content type and body
- **URL match.** Either declarativeNetRequest `urlFilter` syntax (`||example.com/api`, `*`, `^`, `|`) or an RE2 regular expression.
- **Order.** The first matching rule in the list wins when two rules conflict.
- **Site scope.** A rule limited to `example.com` applies to pages on that host and its subdomains, and to requests those pages start.
- **Badge.** The number of rules in force, or `off` when paused.
- **Log.** Which rule touched which request. Kept in session storage, last 300 entries, can be switched off.
- **Import and export.** Own JSON format; import of ModHeader and Requestly exports. Anything that cannot be represented is listed, never dropped silently. Imported profiles are not activated automatically.

### How delay and mock work

declarativeNetRequest has no delay action and cannot supply a response body. Both are done without the `debugger`
permission by wrapping `fetch` and `XMLHttpRequest` in the page. That needs the `scripting` permission, which is optional
and not requested until the user turns on "page access". Without it no hushrule code runs in any page.

## Network isolation

- Extension pages and the background worker run under `default-src 'none'` with `connect-src 'none'`, `form-action 'none'` and scripts from the package only.
- No remote code, no analytics, no update URL of our own, no links that open by themselves.
- `npm run check:offline` fails the build if the manifest's permissions or policy drift from the expected values, or if network and navigation APIs appear in extension code.
- Release archives are byte-for-byte reproducible and each release lists their SHA-256.

The README states what these measures do not cover.

## Permissions

| Permission | Why |
| :-- | :-- |
| `declarativeNetRequestWithHostAccess` | apply header, redirect and block rules |
| `<all_urls>` host access | rules may target any site |
| `webRequest` | observe requests for the log; cannot modify them |
| `storage` | keep profiles locally |
| `scripting` (optional) | delay and mock rules only |

## Structure

TypeScript compiled by `tsc`, no bundler, no framework, no runtime dependencies.

Development dependencies: `typescript`; `@biomejs/biome` (lint and format); `@types/chrome` and `@types/node`
(types); `playwright` (tests load the built extension in Chromium).

## Test plan

- Unit: matcher, compiler, validation, importers, log attribution, zip writer.
- End to end in Chromium against a local server: every rule type, site scope, order, pause, log, badge, import, export, page access on and off, and that `fetch` from the worker and the pages is refused and never reaches the server.
- Matcher parity: our matcher against Chrome's `testMatchOutcome` over a table of patterns and URLs.
- Firefox: the packaged add-on installed in Firefox through geckodriver in CI.
- Build: archives from Linux, macOS and Windows must have equal hashes.

Local servers use ports 18400-18499.

## Left out

Accounts, sync, teams, sharing links, request body changes, script injection, mocking of documents and static files,
delays for anything but `fetch` and `XMLHttpRequest`, and store submission.
