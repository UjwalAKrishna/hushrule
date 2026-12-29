import { type Rule, type UrlMatch, usesCaptures } from "./model.ts";

/** The parts of a request that rules look at, independent of browser. */
export interface RequestInfo {
  url: string;
  method: string;
  type: string;
  /** Origin or URL of the page that started the request, if any. */
  initiator: string | undefined;
}

/**
 * Translates declarativeNetRequest `urlFilter` syntax to a regular expression source.
 * `||` anchors to a host label, `|` to the start or end, `*` is any text and `^` a separator.
 */
export function filterToRegexSource(filter: string): string {
  let rest = filter;
  let source = "";
  if (rest.startsWith("||")) {
    source = "^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?";
    rest = rest.slice(2);
  } else if (rest.startsWith("|")) {
    source = "^";
    rest = rest.slice(1);
  }
  let tail = "";
  if (rest.endsWith("|")) {
    tail = "$";
    rest = rest.slice(0, -1);
  }
  for (const char of rest) {
    if (char === "*") {
      source += ".*";
    } else if (char === "^") {
      source += "(?:[^a-z0-9_.%-]|$)";
    } else {
      source += char.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
    }
  }
  return source + tail;
}

export function matchSource(match: UrlMatch): string {
  return match.kind === "regex"
    ? match.value
    : filterToRegexSource(match.value);
}

const cache = new Map<string, RegExp>();

function matchRegex(match: UrlMatch): RegExp {
  const source = matchSource(match);
  let regex = cache.get(source);
  if (!regex) {
    if (cache.size > 2000) {
      cache.clear();
    }
    regex = new RegExp(source, "i");
    cache.set(source, regex);
  }
  return regex;
}

export function hostOf(url: string | undefined): string {
  if (!url) {
    return "";
  }
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export function hostMatches(host: string, sites: string[]): boolean {
  return sites.some((site) => host === site || host.endsWith(`.${site}`));
}

export function urlMatches(match: UrlMatch, url: string): boolean {
  return !match.value || matchRegex(match).test(url);
}

/** Host that decides the site scope: the page itself for navigations, else the page that asked. */
export function siteOf(request: RequestInfo): string {
  return hostOf(
    request.type === "main_frame" ? request.url : request.initiator,
  );
}

export function ruleMatches(rule: Rule, request: RequestInfo): boolean {
  if (
    rule.resourceTypes.length > 0 &&
    !rule.resourceTypes.some((type) => type === request.type)
  ) {
    return false;
  }
  if (rule.sites.length > 0 && !hostMatches(siteOf(request), rule.sites)) {
    return false;
  }
  return urlMatches(rule.match, request.url);
}

/** Where a redirect rule sends a URL, resolving `\0` to `\9` as `regexSubstitution` does. */
export function redirectTarget(rule: Rule, url: string): string {
  const to = rule.action.type === "redirect" ? rule.action.to : url;
  const groups = usesCaptures(rule) ? matchRegex(rule.match).exec(url) : null;
  if (!groups) {
    return to;
  }
  // regexSubstitution replaces the matched part and keeps the rest of the URL.
  const replaced = to.replace(
    /\\(\d)/g,
    (_, digit: string) => groups[Number(digit)] ?? "",
  );
  return (
    url.slice(0, groups.index) +
    replaced +
    url.slice(groups.index + groups[0].length)
  );
}
