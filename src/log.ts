import {
  type RequestInfo,
  redirectTarget,
  ruleMatches,
  siteOf,
} from "./match.ts";
import { isPageAction, type LogEntry, type Rule } from "./model.ts";

export const LOG_LIMIT = 300;

/** Errors that browsers report when an extension rule blocked the request. */
const BLOCK_ERRORS = new Set([
  "net::ERR_BLOCKED_BY_CLIENT",
  "NS_ERROR_ABORT",
  "NS_ERROR_BLOCKED_BY_POLICY",
]);

export type NetworkEvent =
  | { kind: "sent" }
  | { kind: "redirected"; to: string }
  | { kind: "failed"; error: string };

export function logEntry(
  rule: Rule,
  request: RequestInfo,
  outcome: LogEntry["outcome"],
  time: number,
): LogEntry {
  return {
    time,
    ruleId: rule.id,
    ruleName: rule.name,
    action: rule.action.type,
    method: request.method,
    url: request.url.slice(0, 2048),
    resourceType: request.type,
    site: siteOf(request),
    outcome,
  };
}

function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

/**
 * Works out which rules touched a request from what the browser reported about it. The browser
 * only names the matching rule to unpacked development builds, so the rules are evaluated here.
 */
export function attribute(
  rules: Rule[],
  request: RequestInfo,
  event: NetworkEvent,
  time: number,
): LogEntry[] {
  const matching = rules.filter(
    (rule) =>
      rule.enabled && !isPageAction(rule.action) && ruleMatches(rule, request),
  );
  if (event.kind === "sent") {
    return matching
      .filter((rule) => rule.action.type === "headers")
      .map((rule) => logEntry(rule, request, "matched", time));
  }
  const winner = matching.find((rule) => rule.action.type !== "headers");
  if (!winner) {
    return [];
  }
  const { action } = winner;
  const confirmed =
    event.kind === "redirected"
      ? action.type === "redirect" &&
        sameUrl(redirectTarget(winner, request.url), event.to)
      : action.type === "block" && BLOCK_ERRORS.has(event.error);
  return confirmed ? [logEntry(winner, request, "confirmed", time)] : [];
}
