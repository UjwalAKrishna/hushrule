import {
  isPageAction,
  RESOURCE_TYPES,
  type Rule,
  usesCaptures,
} from "./model.ts";

type NetRule = chrome.declarativeNetRequest.Rule;
type NetCondition = chrome.declarativeNetRequest.RuleCondition;
type NetHeader = chrome.declarativeNetRequest.ModifyHeaderInfo;

export interface Compiled {
  rules: NetRule[];
  /** Id of the hushrule rule behind each entry of `rules`; net rule ids start at 1. */
  owners: string[];
}

function headerInfo(rule: Rule, target: "request" | "response"): NetHeader[] {
  if (rule.action.type !== "headers") {
    return [];
  }
  return rule.action.changes
    .filter((change) => change.target === target)
    .map((change) =>
      change.operation === "remove"
        ? { header: change.name, operation: "remove" }
        : {
            header: change.name,
            operation: change.operation,
            value: change.value,
          },
    );
}

function netAction(rule: Rule): chrome.declarativeNetRequest.RuleAction {
  const { action } = rule;
  switch (action.type) {
    case "headers": {
      const requestHeaders = headerInfo(rule, "request");
      const responseHeaders = headerInfo(rule, "response");
      return {
        type: "modifyHeaders",
        ...(requestHeaders.length > 0 && { requestHeaders }),
        ...(responseHeaders.length > 0 && { responseHeaders }),
      };
    }
    case "redirect":
      return {
        type: "redirect",
        redirect: usesCaptures(rule)
          ? { regexSubstitution: action.to }
          : { url: action.to },
      };
    case "block":
      return { type: "block" };
    default:
      throw new Error(`${action.type} rules do not run in the network layer`);
  }
}

/**
 * Turns the enabled network rules into declarativeNetRequest rules. The first rule in the list
 * gets the highest priority. A site-scoped rule becomes two: one for navigations to the site,
 * which are matched by request host, and one for everything the site's pages load.
 */
export function compileRules(rules: Rule[]): Compiled {
  const compiled: NetRule[] = [];
  const owners: string[] = [];
  const network = rules.filter(
    (rule) => rule.enabled && !isPageAction(rule.action),
  );
  network.forEach((rule, index) => {
    const priority = network.length - index;
    const action = netAction(rule);
    const base: NetCondition = {
      isUrlFilterCaseSensitive: false,
      ...(rule.match.value &&
        (rule.match.kind === "regex"
          ? { regexFilter: rule.match.value }
          : { urlFilter: rule.match.value })),
    };
    const types =
      rule.resourceTypes.length > 0 ? rule.resourceTypes : [...RESOURCE_TYPES];
    const add = (condition: NetCondition) => {
      owners.push(rule.id);
      compiled.push({
        id: owners.length,
        priority,
        action,
        condition: { ...base, ...condition },
      });
    };
    if (rule.sites.length === 0) {
      add({ resourceTypes: types });
      return;
    }
    if (types.includes("main_frame")) {
      add({ resourceTypes: ["main_frame"], requestDomains: rule.sites });
    }
    const loaded = types.filter((type) => type !== "main_frame");
    if (loaded.length > 0) {
      add({ resourceTypes: loaded, initiatorDomains: rule.sites });
    }
  });
  return { rules: compiled, owners };
}

/** Match patterns for the pages where delay and mock rules need to run. */
export function pagePatterns(rules: Rule[]): string[] {
  if (rules.some((rule) => rule.sites.length === 0)) {
    return ["*://*/*"];
  }
  const patterns = new Set<string>();
  for (const site of rules.flatMap((rule) => rule.sites)) {
    patterns.add(`*://${site}/*`);
    if (!/^[\d.]+$|^\[/.test(site)) {
      patterns.add(`*://*.${site}/*`);
    }
  }
  return [...patterns].sort();
}
