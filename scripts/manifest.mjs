/**
 * The manifest is written here once and checked by check-offline.mjs, so a permission or policy
 * change always shows up in review as a change to this file.
 */
export const EXTENSION_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

export function manifestFor(browser, version) {
  const icons = Object.fromEntries(
    [16, 32, 48, 128].map((size) => [size, `icons/icon-${size}.png`]),
  );
  return {
    manifest_version: 3,
    name: "hushrule",
    version,
    description:
      "Header, redirect, block, delay and mock rules, from an extension whose own pages have no network access.",
    icons,
    action: {
      default_popup: "popup.html",
      default_icon: icons,
      default_title: "hushrule",
    },
    options_ui: { page: "editor.html", open_in_tab: true },
    permissions: [
      "declarativeNetRequestWithHostAccess",
      "storage",
      "webRequest",
    ],
    optional_permissions: ["scripting"],
    host_permissions: ["<all_urls>"],
    content_security_policy: { extension_pages: EXTENSION_CSP },
    incognito: browser === "firefox" ? "not_allowed" : "spanning",
    ...(browser === "firefox"
      ? {
          background: { scripts: ["background.js"], type: "module" },
          browser_specific_settings: {
            gecko: {
              id: "hushrule@ujwalakrishna.github.io",
              strict_min_version: "140.0",
              data_collection_permissions: { required: ["none"] },
            },
          },
        }
      : {
          background: { service_worker: "background.js", type: "module" },
          minimum_chrome_version: "121",
        }),
  };
}
