import {
  type Action,
  type ActionType,
  type HeaderChange,
  MAX_DELAY_MS,
  newId,
  parseRule,
  RESOURCE_TYPES,
  type Rule,
} from "../model.ts";
import { ACTION_LABELS } from "./describe.ts";
import { h } from "./dom.ts";

const TYPE_LABELS: Record<(typeof RESOURCE_TYPES)[number], string> = {
  main_frame: "page",
  sub_frame: "frame",
  stylesheet: "stylesheet",
  script: "script",
  image: "image",
  font: "font",
  object: "object",
  xmlhttprequest: "fetch / XHR",
  ping: "ping",
  csp_report: "CSP report",
  media: "media",
  websocket: "WebSocket",
  other: "other",
};

const DEFAULT_ACTIONS: { [T in ActionType]: Extract<Action, { type: T }> } = {
  headers: {
    type: "headers",
    changes: [{ target: "request", operation: "set", name: "", value: "" }],
  },
  redirect: { type: "redirect", to: "" },
  block: { type: "block" },
  delay: { type: "delay", ms: 2000 },
  mock: {
    type: "mock",
    status: 200,
    contentType: "application/json",
    body: "{}",
  },
};

export function blankRule(type: ActionType): Rule {
  return {
    id: newId(),
    name: "",
    enabled: true,
    match: { kind: "filter", value: "" },
    sites: [],
    resourceTypes: [],
    action: structuredClone(DEFAULT_ACTIONS[type]),
  };
}

function field(label: string, control: HTMLElement, hint?: string) {
  return h(
    "label",
    { className: "field" },
    h("span", {}, label),
    control,
    hint && h("small", { className: "muted" }, hint),
  );
}

function select<T extends string>(
  label: string,
  value: T,
  options: Record<T, string>,
) {
  return h(
    "select",
    { "aria-label": label },
    ...Object.entries<string>(options).map(([key, text]) =>
      h("option", { value: key, textContent: text, selected: key === value }),
    ),
  );
}

interface Part {
  nodes: HTMLElement[];
  read: () => Action;
}

function headersPart(action: Extract<Action, { type: "headers" }>): Part {
  const rows = h("div", { className: "header-rows" });
  const readers = new Map<Element, () => HeaderChange>();
  const addRow = (change: HeaderChange) => {
    const target = select("Direction", change.target, {
      request: "request",
      response: "response",
    });
    const operation = select("Operation", change.operation, {
      set: "set",
      append: "append",
      remove: "remove",
    });
    const name = h("input", {
      value: change.name,
      placeholder: "Header-Name",
      "aria-label": "Header name",
      spellcheck: false,
    });
    const value = h("input", {
      value: change.value,
      placeholder: "value",
      "aria-label": "Header value",
      spellcheck: false,
    });
    const syncValue = () => {
      value.disabled = operation.value === "remove";
    };
    operation.addEventListener("change", syncValue);
    syncValue();
    const row = h(
      "div",
      { className: "header-row" },
      target,
      operation,
      name,
      value,
      h("button", {
        type: "button",
        className: "quiet",
        textContent: "Remove",
        "aria-label": "Remove this header",
        onclick: () => {
          readers.delete(row);
          row.remove();
        },
      }),
    );
    readers.set(row, () => ({
      target: target.value as HeaderChange["target"],
      operation: operation.value as HeaderChange["operation"],
      name: name.value,
      value: value.value,
    }));
    rows.append(row);
  };
  action.changes.forEach(addRow);
  return {
    nodes: [
      h("span", { className: "label" }, "Header changes"),
      rows,
      h("button", {
        type: "button",
        className: "quiet add",
        textContent: "Add header",
        onclick: () =>
          addRow({ target: "request", operation: "set", name: "", value: "" }),
      }),
    ],
    read: () => ({
      type: "headers",
      changes: [...readers.values()].map((read) => read()),
    }),
  };
}

function actionPart(action: Action): Part {
  switch (action.type) {
    case "headers":
      return headersPart(action);
    case "redirect": {
      const to = h("input", {
        value: action.to,
        placeholder: "http://localhost:3000/app.js",
        spellcheck: false,
      });
      return {
        nodes: [
          field(
            "Redirect to",
            to,
            "With a regular expression, \\1 to \\9 insert its groups in place of the matched text.",
          ),
        ],
        read: () => ({ type: "redirect", to: to.value }),
      };
    }
    case "block":
      return { nodes: [], read: () => ({ type: "block" }) };
    case "delay": {
      const ms = h("input", {
        type: "number",
        min: "1",
        max: String(MAX_DELAY_MS),
        value: String(action.ms),
      });
      return {
        nodes: [
          field(
            "Delay in milliseconds",
            ms,
            "Applies to fetch and XMLHttpRequest calls made by the page.",
          ),
        ],
        read: () => ({ type: "delay", ms: ms.valueAsNumber }),
      };
    }
    case "mock": {
      const status = h("input", {
        type: "number",
        min: "200",
        max: "599",
        value: String(action.status),
      });
      const contentType = h("input", {
        value: action.contentType,
        spellcheck: false,
      });
      const body = h("textarea", {
        value: action.body,
        rows: 6,
        spellcheck: false,
      });
      return {
        nodes: [
          h(
            "div",
            { className: "pair" },
            field("Status", status),
            field("Content type", contentType),
          ),
          field(
            "Response body",
            body,
            "Answers fetch and XMLHttpRequest calls made by the page. The server is not contacted.",
          ),
        ],
        read: () => ({
          type: "mock",
          status: status.valueAsNumber,
          contentType: contentType.value,
          body: body.value,
        }),
      };
    }
  }
}

/** The rule form. Calls `onsave` with a valid rule or shows what is wrong. */
export function ruleForm(
  rule: Rule,
  onsave: (rule: Rule) => Promise<void>,
  oncancel: () => void,
): HTMLFormElement {
  const name = h("input", { value: rule.name, placeholder: "Local API" });
  const kind = select("Match type", rule.match.kind, {
    filter: "URL filter",
    regex: "Regular expression",
  });
  const pattern = h("input", {
    value: rule.match.value,
    placeholder: "||api.example.com/v1/",
    spellcheck: false,
    "aria-label": "URL match",
  });
  const sites = h("input", {
    value: rule.sites.join(", "),
    placeholder: "example.com, localhost",
    spellcheck: false,
  });
  const types = RESOURCE_TYPES.map((type) => ({
    type,
    box: h("input", {
      type: "checkbox",
      checked: rule.resourceTypes.includes(type),
    }),
  }));
  const typeField = h(
    "details",
    { className: "types", open: rule.resourceTypes.length > 0 },
    h("summary", {}, "Limit to resource types"),
    h(
      "div",
      { className: "checks" },
      ...types.map(({ type, box }) => h("label", {}, box, TYPE_LABELS[type])),
    ),
  );

  let part = actionPart(rule.action);
  const slot = h("div", { className: "stack" }, ...part.nodes);
  const type = select("Action", rule.action.type, ACTION_LABELS);
  const showType = () => {
    typeField.hidden = type.value === "delay" || type.value === "mock";
  };
  type.addEventListener("change", () => {
    part = actionPart(
      structuredClone(DEFAULT_ACTIONS[type.value as ActionType]),
    );
    slot.replaceChildren(...part.nodes);
    showType();
  });
  showType();

  const error = h("p", { className: "problem", role: "alert", hidden: true });
  const form = h(
    "form",
    {
      className: "rule-form stack",
      noValidate: true,
      onsubmit: async (event: SubmitEvent) => {
        event.preventDefault();
        try {
          await onsave(
            parseRule({
              id: rule.id,
              name: name.value,
              enabled: rule.enabled,
              match: { kind: kind.value, value: pattern.value },
              sites: sites.value.split(/[\s,]+/).filter(Boolean),
              resourceTypes: types
                .filter(({ box }) => box.checked)
                .map((item) => item.type),
              action: part.read(),
            }),
          );
        } catch (reason) {
          error.textContent = (reason as Error).message;
          error.hidden = false;
        }
      },
    },
    h("div", { className: "pair" }, field("Name", name), field("Action", type)),
    h(
      "div",
      { className: "field" },
      h("span", {}, "URL match"),
      h("div", { className: "joined" }, kind, pattern),
      h(
        "small",
        { className: "muted" },
        "||host/path matches a host and its subdomains, * any text, ^ a separator, | the start or end. Include the port if the URL has one. Empty matches every URL.",
      ),
    ),
    field(
      "Only on these sites",
      sites,
      "Pages on these hosts and their subdomains. Empty means every site.",
    ),
    slot,
    typeField,
    error,
    h(
      "div",
      { className: "actions" },
      h("button", {
        type: "submit",
        className: "primary",
        textContent: "Save rule",
      }),
      h("button", {
        type: "button",
        textContent: "Cancel",
        onclick: oncancel,
      }),
    ),
  );
  return form;
}
