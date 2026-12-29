export const RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "other",
] as const;

export type ResourceType = (typeof RESOURCE_TYPES)[number];

export interface UrlMatch {
  kind: "filter" | "regex";
  /** Empty matches every URL. */
  value: string;
}

export interface HeaderChange {
  target: "request" | "response";
  operation: "set" | "append" | "remove";
  name: string;
  value: string;
}

export type Action =
  | { type: "headers"; changes: HeaderChange[] }
  | { type: "redirect"; to: string }
  | { type: "block" }
  | { type: "delay"; ms: number }
  | { type: "mock"; status: number; contentType: string; body: string };

export type ActionType = Action["type"];

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  match: UrlMatch;
  /** Hosts the rule is limited to. Empty means every site. */
  sites: string[];
  /** Empty means every resource type. */
  resourceTypes: ResourceType[];
  action: Action;
}

export interface Profile {
  id: string;
  name: string;
  rules: Rule[];
}

export interface State {
  schema: 1;
  paused: boolean;
  logging: boolean;
  activeProfileId: string;
  profiles: Profile[];
}

export interface LogEntry {
  time: number;
  ruleId: string;
  ruleName: string;
  action: ActionType;
  method: string;
  url: string;
  resourceType: string;
  site: string;
  /** `confirmed` when the browser reported the effect, `matched` when only the match is known. */
  outcome: "confirmed" | "matched";
}

export interface Status {
  /** Rules currently in force. */
  active: number;
  /** Reasons why enabled rules are not in force, by rule id. */
  problems: Record<string, string>;
  pageAccess: boolean;
}

export const MAX_DELAY_MS = 60_000;
export const MAX_MOCK_BODY = 1_000_000;
const MAX_TEXT = 8192;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Request headers that declarativeNetRequest allows to be appended to. */
const APPENDABLE_REQUEST_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "access-control-request-headers",
  "cache-control",
  "connection",
  "content-language",
  "cookie",
  "forwarded",
  "if-match",
  "if-none-match",
  "keep-alive",
  "range",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
  "want-digest",
  "x-forwarded-for",
]);

export class ValidationError extends Error {}

export function newId(): string {
  return crypto.randomUUID();
}

export function defaultState(): State {
  const profile: Profile = { id: newId(), name: "Default", rules: [] };
  return {
    schema: 1,
    paused: false,
    logging: true,
    activeProfileId: profile.id,
    profiles: [profile],
  };
}

export function activeProfile(state: State): Profile | undefined {
  return state.profiles.find((p) => p.id === state.activeProfileId);
}

/** True when a redirect target refers to groups of the regular expression, as in `\1`. */
export function usesCaptures({
  match,
  action,
}: Pick<Rule, "match" | "action">): boolean {
  return (
    action.type === "redirect" &&
    match.kind === "regex" &&
    /\\\d/.test(action.to)
  );
}

export function isPageAction(action: Action): boolean {
  return action.type === "delay" || action.type === "mock";
}

/** Reduces user input such as `https://Example.com/path` or `*.example.com` to a bare host. */
export function normaliseSite(input: string): string {
  const text = input.trim().replace(/^\*\./, "");
  let host = "";
  try {
    const url = new URL(text.includes("://") ? text : `http://${text}`);
    host = url.hostname;
  } catch {
    // Reported below.
  }
  if (!host || /[*\s]/.test(host)) {
    throw new ValidationError(`"${input}" is not a host name`);
  }
  return host;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, label: string, max = MAX_TEXT): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${label} must be text`);
  }
  if (value.length > max) {
    throw new ValidationError(`${label} is longer than ${max} characters`);
  }
  return value;
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined) {
    throw new ValidationError(`${label} must be one of ${allowed.join(", ")}`);
  }
  return found;
}

function integer(
  value: unknown,
  min: number,
  max: number,
  label: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new ValidationError(
      `${label} must be a whole number from ${min} to ${max}`,
    );
  }
  return value;
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new ValidationError(`${label} must be a list`);
  }
  return value;
}

function parseMatch(value: unknown): UrlMatch {
  if (!isObject(value)) {
    throw new ValidationError("URL match is missing");
  }
  const kind = oneOf(value.kind, ["filter", "regex"], "match kind");
  const pattern = text(value.value, "URL match", 2000).trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the check is for non-ASCII input
  if (!/^[\x00-\x7f]*$/.test(pattern)) {
    throw new ValidationError(
      "URL match must be ASCII; use punycode or percent-encoding",
    );
  }
  if (kind === "filter" && pattern.startsWith("||*")) {
    throw new ValidationError("a URL filter cannot start with ||*");
  }
  if (kind === "regex" && pattern) {
    try {
      new RegExp(pattern, "i");
    } catch {
      throw new ValidationError("the regular expression is not valid");
    }
  }
  return { kind, value: pattern };
}

function parseHeaderChange(value: unknown): HeaderChange {
  if (!isObject(value)) {
    throw new ValidationError("header change is not an object");
  }
  const target = oneOf(value.target, ["request", "response"], "header target");
  const operation = oneOf(
    value.operation,
    ["set", "append", "remove"],
    "header operation",
  );
  const name = text(value.name, "header name", 256).trim();
  if (!HEADER_NAME.test(name)) {
    throw new ValidationError(`"${name}" is not a valid header name`);
  }
  const content =
    operation === "remove" ? "" : text(value.value ?? "", "header value");
  if (/[\r\n\0]/.test(content)) {
    throw new ValidationError(`the value of ${name} contains a line break`);
  }
  if (
    target === "request" &&
    operation === "append" &&
    !APPENDABLE_REQUEST_HEADERS.has(name.toLowerCase())
  ) {
    throw new ValidationError(
      `browsers do not allow appending to the request header ${name}; use set`,
    );
  }
  return { target, operation, name, value: content };
}

function parseAction(value: unknown, match: UrlMatch): Action {
  if (!isObject(value)) {
    throw new ValidationError("action is missing");
  }
  const type = oneOf(
    value.type,
    ["headers", "redirect", "block", "delay", "mock"],
    "action",
  );
  switch (type) {
    case "headers": {
      const changes = list(value.changes, "header changes").map(
        parseHeaderChange,
      );
      if (changes.length === 0) {
        throw new ValidationError("add at least one header change");
      }
      return { type, changes };
    }
    case "redirect": {
      const to = text(value.to, "redirect target").trim();
      if (!match.value) {
        throw new ValidationError("a redirect needs a URL match");
      }
      const sample = to.replace(/\\\d/g, "1");
      if (!/^https?:\/\/[^/]/i.test(sample) || !URL.canParse(sample)) {
        throw new ValidationError(
          "the redirect target must be a full http or https URL",
        );
      }
      return { type, to };
    }
    case "block":
      return { type };
    case "delay":
      return {
        type,
        ms: integer(value.ms, 1, MAX_DELAY_MS, "delay in milliseconds"),
      };
    case "mock": {
      const contentType = text(value.contentType, "content type", 256).trim();
      if (!/^[\x20-\x7e]*$/.test(contentType)) {
        throw new ValidationError("the content type is not valid");
      }
      return {
        type,
        status: integer(value.status, 200, 599, "status"),
        contentType,
        body: text(value.body, "mock body", MAX_MOCK_BODY),
      };
    }
  }
}

export function parseRule(value: unknown): Rule {
  if (!isObject(value)) {
    throw new ValidationError("rule is not an object");
  }
  const match = parseMatch(value.match);
  const action = parseAction(value.action, match);
  const sites = list(value.sites ?? [], "sites").map((site) =>
    normaliseSite(text(site, "site", 253)),
  );
  const resourceTypes = list(value.resourceTypes ?? [], "resource types").map(
    (type) => oneOf(type, RESOURCE_TYPES, "resource type"),
  );
  if (
    action.type === "block" &&
    !match.value &&
    sites.length === 0 &&
    resourceTypes.length === 0
  ) {
    throw new ValidationError(
      "a block rule needs a URL match, a site or a resource type",
    );
  }
  return {
    id: text(value.id ?? newId(), "rule id", 64),
    name: text(value.name ?? "", "rule name", 200).trim() || "Untitled rule",
    enabled: value.enabled !== false,
    match,
    sites: [...new Set(sites)],
    resourceTypes: isPageAction(action) ? [] : [...new Set(resourceTypes)],
    action,
  };
}

export function parseProfile(value: unknown): Profile {
  if (!isObject(value)) {
    throw new ValidationError("profile is not an object");
  }
  const name = text(value.name, "profile name", 200).trim() || "Untitled";
  const rules = list(value.rules, "rules").map((rule, index) => {
    try {
      return parseRule(rule);
    } catch (error) {
      throw new ValidationError(
        `profile "${name}", rule ${index + 1}: ${(error as Error).message}`,
      );
    }
  });
  return { id: text(value.id ?? newId(), "profile id", 64), name, rules };
}

export function parseState(value: unknown): State {
  if (!isObject(value) || value.schema !== 1) {
    throw new ValidationError("saved data has an unknown format");
  }
  const profiles = list(value.profiles, "profiles").map(parseProfile);
  const ids = [
    ...profiles.map((p) => p.id),
    ...profiles.flatMap((p) => p.rules.map((r) => r.id)),
  ];
  if (new Set(ids).size !== ids.length) {
    throw new ValidationError("two profiles or rules share an id");
  }
  const first = profiles[0];
  if (!first) {
    throw new ValidationError("at least one profile is needed");
  }
  return {
    schema: 1,
    paused: value.paused === true,
    logging: value.logging !== false,
    activeProfileId:
      profiles.find((p) => p.id === value.activeProfileId)?.id ?? first.id,
    profiles,
  };
}
