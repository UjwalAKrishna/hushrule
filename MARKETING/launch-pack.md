# Launch pack

Text to adapt before posting. Replace the parts in square brackets. Check every claim against the README on the day.

## One line

Request rules for Chrome, Edge and Firefox, from an extension whose own pages have no network access.

## Short description

hushrule changes headers and redirects, blocks, delays or mocks requests while you develop. There is no account and no server. Its popup, editor and background worker run under `connect-src 'none'`, so the browser refuses network calls from them, and release zips can be rebuilt byte for byte.

## Show HN

Title:

> Show HN: Hushrule – request rules extension whose own pages can't make network calls

First comment:

> hushrule does header, redirect and block rules with declarativeNetRequest. The manifest sets `connect-src 'none'`, so fetch, XHR, WebSocket and beacons fail in the worker, the popup and the editor. The zips are stored uncompressed with fixed dates, and CI fails unless Linux, macOS and Windows produce the same bytes.
>
> What that does not prove: CSP does not cover opening a tab, or a redirect rule that attaches data to a page's request, and an update can change the policy. The README lists these. The build has a check for such calls, but it is a text search, not a proof.
>
> declarativeNetRequest cannot delay requests or change bodies. For those two it wraps fetch and XHR inside the page. That needs the `scripting` permission, which is optional and off by default.
>
> A detail that may interest people here: browsers only name the matching rule to unpacked development builds, so the log runs its own copy of the URL matcher. A test compares it with Chrome's `testMatchOutcome`.
>
> [Your own reason for building it.]

## Reddit

### r/webdev

Title: A header and redirect extension with no account and no server

> I made a small extension for request rules: headers, redirects, blocks, delays and mocked fetch responses, with profiles and per-site scope. Rules stay on your machine, and the extension's own pages run under a policy that refuses network calls. MIT licensed.
>
> Limits: delays and mocks only work for fetch and XHR, and the log can say that a header rule matched but not that the header changed, because browsers do not report it.
>
> It can import JSON from ModHeader and Requestly. I wrote that from their documentation, so if your file does not come through, a redacted sample would help.
>
> [link]

### r/firefox

Title: Request rules add-on for Firefox, built on declarativeNetRequest

> Headers, redirects, blocks, delays and mocks. No data collection, declared as such in the manifest. [Store link once it is signed. Until then it can only be loaded as a temporary add-on.]
>
> [link]

## X or Mastodon

1. Request-rules extensions can read every site you visit. hushrule does headers, redirects, blocks, delays and mocks, and the browser refuses network calls from its own pages. No account. [link]
2. "Cannot phone home" is easy to say, so here is what our CSP covers, what it does not, and how to rebuild the zip and get the same SHA-256. [link to the README section]
3. Mock a 503 and look at your error state without touching the backend. [demo video]

## Gallery captions

1. A header rule for one site, made in the editor
2. The log names the rule that touched each request
3. The privacy tab shows the installed policy and what it does not prove
4. An import is previewed first, with everything that could not be carried over

## Questions to expect

- **Why all sites?** Browsers allow header changes and redirects only with host access. It can be narrowed in the browser's settings.
- **How do I know an update stays clean?** You do not, automatically. Load the zip yourself and compare hashes, or build from source.
- **Why not the debugger permission?** It can mock anything, but it shows a warning bar and gives the extension far more power.
- **Is it affiliated with ModHeader or Requestly?** No.
