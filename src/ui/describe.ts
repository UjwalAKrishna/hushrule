import type { ActionType, Rule } from "../model.ts";

export const ACTION_LABELS: Record<ActionType, string> = {
  headers: "Headers",
  redirect: "Redirect",
  block: "Block",
  delay: "Delay",
  mock: "Mock",
};

/** One line that says what the rule does, without where it applies. */
export function describeAction({ action }: Rule): string {
  switch (action.type) {
    case "headers":
      return action.changes
        .map((change) => {
          const where = change.target === "request" ? "request" : "response";
          return change.operation === "remove"
            ? `remove ${where} ${change.name}`
            : `${change.operation} ${where} ${change.name}: ${change.value}`;
        })
        .join(", ");
    case "redirect":
      return `to ${action.to}`;
    case "block":
      return "cancel the request";
    case "delay":
      return `wait ${action.ms} ms`;
    case "mock":
      return `answer ${action.status} ${action.contentType}`.trim();
  }
}

export function describeScope(rule: Rule): string {
  const parts = [rule.match.value || "every URL"];
  if (rule.sites.length > 0) {
    parts.push(`on ${rule.sites.join(", ")}`);
  }
  if (rule.resourceTypes.length > 0) {
    parts.push(rule.resourceTypes.join(", "));
  }
  return parts.join(" · ");
}
