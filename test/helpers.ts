import {
  type Action,
  defaultState,
  newId,
  type Rule,
  type State,
} from "../src/model.ts";

export function rule(action: Action, extra: Partial<Rule> = {}): Rule {
  return {
    id: newId(),
    name: action.type,
    enabled: true,
    match: { kind: "filter", value: "" },
    sites: [],
    resourceTypes: [],
    action,
    ...extra,
  };
}

export const filter = (value: string) => ({ kind: "filter" as const, value });
export const regex = (value: string) => ({ kind: "regex" as const, value });

export function setHeader(
  name: string,
  value: string,
  target: "request" | "response" = "request",
): Action {
  return {
    type: "headers",
    changes: [{ target, operation: "set", name, value }],
  };
}

export function stateWith(...rules: Rule[]): State {
  const state = defaultState();
  return {
    ...state,
    profiles: state.profiles.map((profile) => ({ ...profile, rules })),
  };
}
