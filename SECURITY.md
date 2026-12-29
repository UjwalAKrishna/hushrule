# Security Policy

## Supported versions

Only the latest release of hushrule receives security fixes. Older versions are not patched; upgrade to the most recent release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities through GitHub private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability**. This keeps the report private between you and the maintainers until a fix is available.

Include:

- the hushrule version and the browser with its version
- the steps, rule or file needed to reproduce the issue
- the impact you expect

You can expect an acknowledgement within a few business days. Confirmed issues are fixed in a new release, and the advisory is published once users have had a reasonable chance to upgrade.

## Scope

Of particular interest:

- any way for the background worker, the popup or the editor to send data to a server
- a web page that can read or change profiles, or reach messages meant for the extension's own pages
- an imported file that runs code or takes effect without being activated
- two builds of the same commit that differ

By design, a page can read the delay and mock rules that apply to it while page access is on, and can detect that `fetch` is wrapped.
