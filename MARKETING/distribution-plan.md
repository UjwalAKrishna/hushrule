# Distribution plan

Audience: web developers and testers who change headers or redirect scripts while they work, and the people at their companies who decide which extensions are allowed.

Position: the same local job as the well-known request-rules extensions, with no server behind it, and a way to check that. The privacy claim is the reason to switch, so it must stay exact. Always link to the README section "What 'cannot phone home' means" next to it.

## Order of work

1. **Make the repository public.** Check the README images and the CI badge while logged out. Turn on private vulnerability reporting, which SECURITY.md refers to.
2. **Release v1.0.0.** Merge `develop` into `main`, set the date in CHANGELOG.md, tag `v1.0.0`. The workflow attaches both zips and `SHA256SUMS`. Download them and compare with a local build.
3. **Deploy the site** to the Cloudflare Pages project `hushrule`, or change the address in `website/` if the name is taken.
4. **Submit to the stores** (below). Reviews take time and the all-sites permission usually means a manual look.
5. **Announce** once at least one store listing is live. Loading an unpacked extension is too much to ask from most readers. Hacker News and the GitHub audience are the exception.

## Stores

| Store | Upload | Notes |
| :-- | :-- | :-- |
| Chrome Web Store | `hushrule-1.0.0-chrome.zip` | Paid one-time developer registration. Needs a privacy tab answer for each permission. |
| Edge Add-ons | the same zip | Partner Center account |
| addons.mozilla.org | `hushrule-1.0.0-firefox.zip` | Source is plain `tsc` output. Attach the repository and the build commands if asked. |

Answers for the permission questions:

- **Single purpose:** apply request rules that the user writes, on this device.
- **Host access to all sites:** the user can write a rule for any site, and browsers allow header changes and redirects only with host access.
- **webRequest:** fills the local log of which rule touched which request. Observation only.
- **declarativeNetRequestWithHostAccess:** applies the rules.
- **storage:** keeps profiles on the device.
- **scripting (optional):** delay and mock rules wrap `fetch` and `XMLHttpRequest` in the pages the user names. Requested only when the user turns on page access.
- **Remote code:** none. **Data collection:** none.

Listing text: use the README's first sentence, the rules table and the limits. Do not use other products' names in the title or the keywords.

## Channels

| Channel | When | What |
| :-- | :-- | :-- |
| Show HN | after the release | The claim, its limits and how to verify it. Expect questions about WebRTC, tabs and updates; the README answers them. |
| r/webdev, r/firefox, r/chrome_extensions | after a store listing | Read the rules on self-promotion first. Lead with one problem. |
| dev.to or a blog | the week after | How to make a reproducible extension zip, and what a content security policy does not cover |
| Existing threads that ask for a local alternative | when they come up | Answer the question, say that you are the author, one link |
| Awesome lists for browser extensions and web debugging | after some use | Follow each list's rules |

## Watch

- Issues about imports that fail: the importers were written from public documentation, so real files are the most useful feedback.
- Store review questions about `<all_urls>` and `webRequest`.
- Browser changes to declarativeNetRequest. The matcher comparison test fails when Chrome's behaviour moves away from ours.

There are no usage numbers, because the extension does not report any. Use store statistics, stars and issues.
