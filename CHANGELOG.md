# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and the project uses Semantic Versioning.

## [1.0.0] - 2026-12-29

First version.

### Added

- Header, redirect and block rules through declarativeNetRequest
- Delay and mock rules for `fetch` and `XMLHttpRequest`, behind an optional permission
- Profiles, site scope, pause and a badge with the number of rules in force
- Log of which rule touched which request
- JSON export and import, and import of ModHeader and Requestly files
- `connect-src 'none'` for all extension pages, checked in every build
- Reproducible archives for Chrome, Edge and Firefox
