import {
  type Action,
  type HeaderChange,
  newId,
  type Profile,
  parseProfile,
  parseRule,
  RESOURCE_TYPES,
  type ResourceType,
  type Rule,
  type UrlMatch,
  usesCaptures,
  ValidationError,
} from "./model.ts";

export type ImportFormat = "hushrule" | "ModHeader" | "Requestly";

export interface ImportResult {
  format: ImportFormat;
  profiles: Profile[];
  /** One line for everything that was left out or changed. */
  notes: string[];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const string = (value: unknown): string =>
  typeof value === "string" ? value : "";
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string" && item !== "",
  );
const enabled = (value: Json): boolean => value.enabled !== false;

const escapeRegex = (text: string): string =>
  text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

export function exportProfiles(profiles: Profile[]): string {
  const clean = profiles.map(({ name, rules }) => ({
    name,
    rules: rules.map(({ id: _, ...rule }) => rule),
  }));
  return `${JSON.stringify({ format: "hushrule", version: 1, profiles: clean }, null, 2)}\n`;
}

export function importText(text: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ValidationError("this is not valid JSON");
  }
  if (isObject(data) && data.format === "hushrule") {
    return importOwn(data);
  }
  const items = Array.isArray(data)
    ? objects(data)
    : isObject(data)
      ? [data]
      : [];
  if (items.some((item) => "ruleType" in item || item.objectType === "group")) {
    return importRequestly(items);
  }
  if (items.some(isModHeaderProfile)) {
    return importModHeader(items.filter(isModHeaderProfile));
  }
  throw new ValidationError(
    "this file is not a hushrule, ModHeader or Requestly export",
  );
}

function importOwn(data: Json): ImportResult {
  if (data.version !== 1) {
    throw new ValidationError(
      `this file uses format version ${String(data.version)}; this build reads version 1`,
    );
  }
  if (!Array.isArray(data.profiles) || data.profiles.length === 0) {
    throw new ValidationError("the file contains no profiles");
  }
  // New ids, so importing the same file twice gives two independent copies.
  const profiles = data.profiles.map((item) => {
    const profile = parseProfile(item);
    return {
      ...profile,
      id: newId(),
      rules: profile.rules.map((rule) => ({ ...rule, id: newId() })),
    };
  });
  return { format: "hushrule", profiles, notes: [] };
}

/** Builds a rule through the normal validation and turns a failure into a note. */
function tryRule(
  draft: Omit<Rule, "id">,
  label: string,
  notes: string[],
): Rule[] {
  try {
    return [parseRule({ ...draft, id: newId() })];
  } catch (error) {
    notes.push(`${label}: skipped, ${(error as Error).message}`);
    return [];
  }
}

// ModHeader ---------------------------------------------------------------------------------

const MODHEADER_KEYS = [
  "headers",
  "respHeaders",
  "cookieHeaders",
  "setCookieHeaders",
  "cspHeaders",
  "urlReplacements",
];

function isModHeaderProfile(item: Json): boolean {
  return MODHEADER_KEYS.some((key) => Array.isArray(item[key]));
}

/** Filters that are absent in hushrule. A profile that uses one would apply too widely. */
const MODHEADER_UNSUPPORTED_FILTERS: Record<string, string> = {
  excludeUrlFilters: "exclude URL filters",
  tabFilters: "tab filters",
  tabGroupFilters: "tab group filters",
  windowFilters: "window filters",
  timeFilters: "time filters",
};

function importModHeader(items: Json[]): ImportResult {
  const notes: string[] = [];
  const profiles = items.map((item, index) => {
    const name = string(item.title).slice(0, 200) || `ModHeader ${index + 1}`;
    return { id: newId(), name, rules: modHeaderRules(item, name, notes) };
  });
  return { format: "ModHeader", profiles, notes };
}

function modHeaderChanges(
  item: Json,
  key: string,
  target: HeaderChange["target"],
): { change: HeaderChange; on: boolean }[] {
  return objects(item[key])
    .filter((header) => string(header.name).trim() !== "")
    .map((header) => {
      const value = string(header.value);
      const append =
        header.appendMode === true || string(header.appendMode) === "append";
      return {
        on: enabled(header),
        change: {
          target,
          // ModHeader removes a header when its value is empty.
          operation: value === "" ? "remove" : append ? "append" : "set",
          name: string(header.name).trim(),
          value,
        },
      };
    });
}

function modHeaderRules(item: Json, name: string, notes: string[]): Rule[] {
  const active = (key: string) => objects(item[key]).filter(enabled);
  const unsupported = Object.entries(MODHEADER_UNSUPPORTED_FILTERS)
    .filter(([key]) => active(key).length > 0)
    .map(([, label]) => label);
  if (unsupported.length > 0) {
    notes.push(
      `${name}: ${unsupported.join(", ")} not supported, so its rules are imported switched off`,
    );
  }
  for (const key of ["cookieHeaders", "setCookieHeaders", "cspHeaders"]) {
    if (active(key).length > 0) {
      notes.push(`${name}: ${key} skipped, add them as plain headers`);
    }
  }
  const matches: UrlMatch[] = active("urlFilters")
    .map((filter) => string(filter.urlRegex) || string(filter.urlPattern))
    .filter(Boolean)
    .map((value) => ({ kind: "regex", value }));
  const resourceTypes = knownTypes(
    active("resourceFilters").flatMap((filter) => strings(filter.resourceType)),
    name,
    notes,
  );
  const sites = active("initiatorDomainFilters").flatMap((filter) =>
    strings(filter.domain ?? filter.value),
  );
  const on = unsupported.length === 0;
  const rules: Rule[] = [];

  for (const [index, replacement] of objects(item.urlReplacements).entries()) {
    const from = string(replacement.name);
    const to = string(replacement.value);
    if (!from) {
      continue;
    }
    const label = `${name}, redirect ${index + 1}`;
    rules.push(
      ...tryRule(
        {
          name: `Redirect ${from}`.slice(0, 200),
          enabled: on && enabled(replacement),
          // ModHeader replaces the matched text and keeps the rest of the URL.
          match: { kind: "regex", value: `(?:${from})(.*)$` },
          sites,
          resourceTypes,
          action: {
            type: "redirect",
            to: `${to.replace(/\$(\d)/g, "\\$1")}\\${countGroups(from) + 1}`,
          },
        },
        label,
        notes,
      ),
    );
  }

  const all = [
    ...modHeaderChanges(item, "headers", "request"),
    ...modHeaderChanges(item, "respHeaders", "response"),
  ];
  // Header switches are per header in ModHeader and per rule here, so there is one rule per header.
  for (const { change, on: headerOn } of all) {
    for (const match of matches.length > 0
      ? matches
      : [{ kind: "filter", value: "" } satisfies UrlMatch]) {
      rules.push(
        ...tryRule(
          {
            name: `${change.operation === "remove" ? "Remove" : "Set"} ${change.name}`,
            enabled: on && headerOn,
            match,
            sites,
            resourceTypes,
            action: { type: "headers", changes: [change] },
          },
          `${name}, header ${change.name}`,
          notes,
        ),
      );
    }
  }
  return rules;
}

function countGroups(source: string): number {
  try {
    return (new RegExp(`${source}|`).exec("")?.length ?? 1) - 1;
  } catch {
    return 0;
  }
}

function knownTypes(
  values: string[],
  name: string,
  notes: string[],
): ResourceType[] {
  const known = RESOURCE_TYPES.filter((type) =>
    values.some((value) => value.toLowerCase() === type),
  );
  const unknown = values.filter(
    (value) => !RESOURCE_TYPES.some((type) => type === value.toLowerCase()),
  );
  if (unknown.length > 0) {
    notes.push(`${name}: resource type ${unknown.join(", ")} not supported`);
  }
  return known;
}

// Requestly ---------------------------------------------------------------------------------

function importRequestly(items: Json[]): ImportResult {
  const notes: string[] = [];
  const groups = new Map<string, Profile>();
  const profileFor = (id: string, name: string) => {
    let profile = groups.get(id);
    if (!profile) {
      profile = { id: newId(), name, rules: [] };
      groups.set(id, profile);
    }
    return profile;
  };
  const inactiveGroups = new Set<string>();
  for (const item of items.filter((entry) => entry.objectType === "group")) {
    const name = string(item.name) || "Requestly group";
    profileFor(string(item.id), name.slice(0, 200));
    if (item.status === "Inactive") {
      inactiveGroups.add(string(item.id));
      notes.push(
        `${name}: the group was off, so its rules are imported switched off`,
      );
    }
  }
  for (const item of items.filter((entry) => "ruleType" in entry)) {
    const groupId = string(item.groupId);
    const profile = groups.get(groupId) ?? profileFor("", "Requestly");
    profile.rules.push(
      ...requestlyRules(item, !inactiveGroups.has(groupId), notes),
    );
  }
  return {
    format: "Requestly",
    profiles: [...groups.values()].filter((p) => p.rules.length > 0),
    notes,
  };
}

function requestlyRules(item: Json, groupOn: boolean, notes: string[]): Rule[] {
  const name = (string(item.name) || "Requestly rule").slice(0, 200);
  const pairs = objects(item.pairs);
  if (pairs.length === 0) {
    notes.push(`${name}: skipped, it has no conditions`);
  }
  return pairs.flatMap((pair, index) => {
    const label = pairs.length > 1 ? `${name} (${index + 1})` : name;
    try {
      const match = requestlyMatch(isObject(pair.source) ? pair.source : {});
      const scope = requestlyScope(
        isObject(pair.source) ? pair.source : {},
        label,
        notes,
      );
      return tryRule(
        {
          name: label.slice(0, 200),
          enabled: groupOn && scope.complete && item.status !== "Inactive",
          match,
          sites: scope.sites,
          resourceTypes: scope.resourceTypes,
          action: requestlyAction(string(item.ruleType), pair, match),
        },
        label,
        notes,
      );
    } catch (error) {
      notes.push(`${label}: skipped, ${(error as Error).message}`);
      return [];
    }
  });
}

/** Requestly conditions become regular expressions unless the filter syntax can express them. */
function requestlyMatch(source: Json): UrlMatch {
  const key = string(source.key).toLowerCase() || "url";
  const operator = string(source.operator);
  const value = string(source.value);
  if (key !== "url" && key !== "host") {
    throw new ValidationError(`conditions on "${key}" are not supported`);
  }
  if (!value) {
    return { kind: "filter", value: "" };
  }
  const regex = (body: string): UrlMatch => ({ kind: "regex", value: body });
  if (key === "host") {
    const host = "^[a-z]+://";
    const end = "(?::\\d+)?(?:[/?]|$)";
    if (operator === "Equals") {
      return regex(`${host}${escapeRegex(value)}${end}`);
    }
    if (operator === "Contains") {
      return regex(`${host}[^/?]*${escapeRegex(value)}`);
    }
    throw new ValidationError(
      `the operator "${operator}" on the host is not supported`,
    );
  }
  switch (operator) {
    case "Contains":
      return regex(escapeRegex(value));
    case "Equals":
      return regex(`^${escapeRegex(value)}$`);
    case "Wildcard_Matches":
      return regex(`^${value.split("*").map(escapeRegex).join("(.*)")}$`);
    case "Matches": {
      const literal = /^\/(.*)\/([a-z]*)$/s.exec(value);
      return regex(literal?.[1] ?? value);
    }
    default:
      throw new ValidationError(`the operator "${operator}" is not supported`);
  }
}

const REQUESTLY_TYPES: Record<string, ResourceType> = {
  mainDocument: "main_frame",
  iFrameDocument: "sub_frame",
  JS: "script",
  CSS: "stylesheet",
  Image: "image",
  Media: "media",
  Font: "font",
  WebSocket: "websocket",
};

function requestlyScope(source: Json, label: string, notes: string[]) {
  const filters = Array.isArray(source.filters)
    ? objects(source.filters)
    : isObject(source.filters)
      ? [source.filters]
      : [];
  const sites: string[] = [];
  const types: string[] = [];
  let complete = true;
  for (const [key, value] of filters.flatMap((f) => Object.entries(f))) {
    const values = strings(value);
    if (key === "pageDomains") {
      sites.push(...values);
    } else if (key === "resourceType") {
      types.push(...values.map((type) => REQUESTLY_TYPES[type] ?? type));
    } else if (
      isObject(value) ? Object.keys(value).length > 0 : values.length > 0
    ) {
      complete = false;
      notes.push(
        `${label}: the filter "${key}" is not supported, so the rule is imported switched off`,
      );
    }
  }
  const resourceTypes = knownTypes(types, label, notes);
  if (types.length > 0 && resourceTypes.length === 0) {
    complete = false;
  }
  return { sites, resourceTypes, complete };
}

function requestlyAction(
  ruleType: string,
  pair: Json,
  match: UrlMatch,
): Action {
  switch (ruleType) {
    case "Cancel":
      return { type: "block" };
    case "Redirect": {
      const kind = string(pair.destinationType);
      if (kind && kind !== "url") {
        throw new ValidationError(
          `redirects to "${kind}" live on Requestly's side`,
        );
      }
      const to = string(pair.destination).replace(/\$(\d)/g, "\\$1");
      if (usesCaptures({ match, action: { type: "redirect", to } })) {
        // A target with captures replaces the matched text only, so match the whole URL.
        match.value = `^.*?(?:${match.value}).*$`;
      }
      return { type: "redirect", to };
    }
    case "Headers":
      return { type: "headers", changes: requestlyHeaders(pair) };
    case "Delay":
      return { type: "delay", ms: Number(pair.delay) };
    case "Response": {
      const response = isObject(pair.response) ? pair.response : pair;
      if (string(response.type) !== "static") {
        throw new ValidationError("only static response bodies are supported");
      }
      const body = string(response.value);
      return {
        type: "mock",
        status: Number(response.statusCode) || 200,
        contentType: /^\s*[[{]/.test(body) ? "application/json" : "text/plain",
        body,
      };
    }
    default:
      throw new ValidationError(`rule type "${ruleType}" is not supported`);
  }
}

function requestlyHeaders(pair: Json): HeaderChange[] {
  const change = (item: Json, target: HeaderChange["target"]) => ({
    target,
    operation:
      string(item.type) === "Remove" ? ("remove" as const) : ("set" as const),
    name: string(item.header),
    value: string(item.value),
  });
  const { modifications } = pair;
  if (isObject(modifications)) {
    return [
      ...objects(modifications.Request).map((m) => change(m, "request")),
      ...objects(modifications.Response).map((m) => change(m, "response")),
    ];
  }
  // Older exports keep one header per pair, with the direction in `target`.
  const items = Array.isArray(modifications) ? objects(modifications) : [pair];
  return items.map((m) =>
    change(m, string(m.target) === "Response" ? "response" : "request"),
  );
}
