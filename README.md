<img src="static/icons/logo.svg" alt="" width="72">

# hushrule

Request rules for Chrome, Edge and Firefox: change headers, redirect, block, delay and mock requests, from an extension whose own pages have no network access.

[![CI](https://img.shields.io/github/actions/workflow/status/UjwalAKrishna/hushrule/ci.yml?branch=main&label=CI)](https://github.com/UjwalAKrishna/hushrule/actions/workflows/ci.yml)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-green)](LICENSE)

**Install:** download the zip for your browser from [Releases](https://github.com/UjwalAKrishna/hushrule/releases), unzip it, and load the folder with *Load unpacked* on `chrome://extensions` (Developer mode on). Or build it:

```sh
git clone https://github.com/UjwalAKrishna/hushrule && cd hushrule && npm ci && npm run build
```

and load `dist/chrome`. There are no store listings yet. For Firefox see [below](#firefox).

[![A header rule, a block rule and a mock applied to a local test shop](assets/demo.gif)](assets/demo.mp4)

## Quick start

1. Click the hushrule icon, then **Edit rules**.
2. Press **Headers**, enter `X-Hello` and `world`, and **Save rule**. The badge shows `1`.
3. Load any page. The **Log** tab lists the request with the name of your rule. The browser's network panel, or an echo page of your own, shows the header.

## Rules

| Action | What it does | Applies to |
| :-- | :-- | :-- |
| Headers | Set, append or remove request and response headers | every request type |
| Redirect | Send the request to a fixed URL, or use `\1` to `\9` from a regular expression | every request type |
| Block | Cancel the request | every request type |
| Delay | Hold the call for 1 to 60,000 ms | `fetch` and asynchronous `XMLHttpRequest` calls made by a page |
| Mock | Answer with a status from 200 to 599, a content type and a body | the same as Delay |

- **URL filter:** `||example.com/api` matches a host and its subdomains, `*` is any text, `^` is a separator or the end, `|` marks the start or end of the URL. Include the port if there is one. Matching ignores case. An empty match means every URL.
- **Regular expression:** [RE2 syntax](https://github.com/google/re2/wiki/Syntax), so no lookahead or backreferences. With captures in the target, only the matched text is replaced; anchor with `^` and `$` to replace the whole URL.
- **Sites:** a rule limited to `example.com` applies to pages on that host and its subdomains and to what those pages load. Requests made inside an embedded frame from another site belong to that other site.
- **Order:** when rules conflict, the first one in the list wins.
- **Profiles:** one profile is active at a time. The switch at the top pauses everything.

### Page access

Browsers have no network rule for delays or response bodies. For those two, hushrule wraps `fetch` and `XMLHttpRequest` inside the pages your rules name. This needs the optional `scripting` permission, which is off until you turn on **Privacy > Page access**. Until then no hushrule code runs in any page, and delay and mock rules are shown as not in force. Pages can read the delay and mock rules that apply to them. Reload open pages after changing the setting.

### Log

The log keeps the last 300 entries in memory until the browser closes, and can be switched off. *Confirmed* means the browser reported the block or redirect, or the page wrapper applied the delay or mock. *Matched* means the request was sent and the rule matches it: browsers do not tell installed extensions whether a header was really changed.

### Import and export

Export writes one JSON file with your profiles, including header values as typed, so remove tokens before you share it. Import reads that format and JSON exports from ModHeader and Requestly. You see a preview first, imported rules arrive as new profiles, and nothing is active until you switch to one.

| From | Imported | Not imported (listed in the preview) |
| :-- | :-- | :-- |
| ModHeader | request and response headers, URL replacements, URL, resource type and initiator domain filters | cookie, set-cookie and CSP modifiers. Profiles with exclude, tab, window or time filters are imported switched off. |
| Requestly | Headers, Redirect to a URL, Cancel, Delay, static Response rules; page domain and resource type filters | all other rule types, code responses, mock files. Rules with other filters are imported switched off. |

The two importers were written from the field names we could find described in public and were tested with hand-written files, not with files exported from those products, so treat them as untested against real exports. If yours does not import cleanly, please open an issue with a redacted sample.

## What "cannot phone home" means

The claim is about hushrule's own code: the background worker, the popup and the editor.

**The browser enforces:**

- `connect-src 'none'` in the manifest's content security policy. `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon` fail in all three places.
- `default-src 'none'` with scripts, styles and images from the package only, and `form-action 'none'`. Remote code cannot load.
- Without page access, the extension has no permission to run code in pages.

**Each build checks:**

- `npm run check:offline` fails if the manifest's permissions or policy differ from the expected ones, or if network, navigation or dynamic code APIs appear in the extension's code. It is a text search that catches mistakes and makes changes visible. It would not stop someone who hides code on purpose.
- The end-to-end tests try to send data from the worker, the popup and the editor while a local server listens, and expect nothing to arrive.
- CI builds on Linux, Windows and macOS and fails unless the archives are identical.

**What none of this guarantees:**

- A content security policy does not cover every way out. An extension with these permissions could open a tab with data in the URL, or install a redirect or header rule that attaches data to a page's own request. hushrule's source does neither on its own, but the browser would not stop it.
- WebRTC is not reliably covered by the policy either. The offline check looks for it.
- With page access on, the wrapper runs inside the page, where the page's policy applies and not hushrule's. It passes calls through and starts none itself.
- An update can change the policy or the code. Loading the zip yourself means no automatic updates.
- Rules act on your traffic. A redirect in a file someone sent you sends your requests where they chose. Read the preview.

### Verify a release

Each release lists the SHA-256 of its zips. The archives are stored without compression and with fixed dates, so the same source gives the same bytes:

```sh
git checkout v1.0.0
npm ci
npm run build     # prints the SHA-256 of both archives
```

This shows that the zip matches the source. It does not show that the source is harmless; for that, read it. A store may re-sign or repackage an extension, so a store copy will not have the same hash.

## Permissions

| Permission | Why |
| :-- | :-- |
| Access to all sites | Browsers allow header changes and redirects only where the extension has host access. You can narrow it in the browser's extension settings. |
| `declarativeNetRequestWithHostAccess` | Header, redirect and block rules |
| `webRequest` | Watches requests to fill the log. In this form it cannot change them. |
| `storage` | Keeps profiles on this device |
| `scripting` (optional) | Delay and mock rules |

## Firefox

Firefox 140 or later. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select `hushrule-1.0.0-firefox.zip`. Firefox removes temporary add-ons when it closes. A permanent install needs a copy signed by Mozilla, which does not exist yet.

## Limits

- Delays and mocks do not cover documents, scripts, images, synchronous `XMLHttpRequest`, or requests from workers.
- `append` on request headers works only for the headers browsers allow, such as `Cookie` and `Accept`.
- Rules do not apply to browser pages, extension stores or requests from other extensions.
- Other extensions that change the same header or request can win; browsers decide by install order.
- No request body changes, no script injection, no accounts, sync or team features.

## What is tested

| Where | What |
| :-- | :-- |
| Node, on Linux, Windows and macOS | validation, matcher, rule compiler, importers, log, archive writer, offline check |
| Chromium with the built extension | every rule type, site scope, order, pause, log, badge, import, export, page access, restart, network isolation, and our matcher against Chrome's own |
| Firefox with the built add-on | import, headers, block, redirect, log, page access, mock, refused `fetch` |

The Chromium tests were also run by hand in Edge 159 (`CHANNEL=msedge npm run test:e2e`). Not tested: Chrome's own branded build, Firefox for Android, private windows, and the browsers' visible permission dialogs, which the automated runs skip.

## Development

```sh
npm ci
npm run lint && npm run typecheck
npm test
npm run build && npm run check:offline
npx playwright install chromium && npm run test:e2e
npm run test:firefox     # needs Firefox and geckodriver
```

TypeScript compiled by `tsc`, no bundler, no framework, no runtime dependencies. [SPEC.md](SPEC.md) describes the scope.

The site in `website/` is static. Deploy it with `npx wrangler pages deploy website --project-name hushrule`, and raise the `?v=` number in `index.html` or `app.js` when a file changes.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Security reports: [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). hushrule is not affiliated with ModHeader or Requestly; the names are used to say which files it can read.
