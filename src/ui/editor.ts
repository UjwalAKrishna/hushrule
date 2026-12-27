import { exportProfiles, type ImportResult, importText } from "../importers.ts";
import { type Snapshot, send } from "../messages.ts";
import {
  activeProfile,
  type LogEntry,
  newId,
  type Profile,
  type Rule,
  type State,
} from "../model.ts";
import { ACTION_LABELS, describeAction, describeScope } from "./describe.ts";
import { byId, h, toggle } from "./dom.ts";
import { blankRule, ruleForm } from "./form.ts";

const TABS = ["rules", "log", "transfer", "privacy"] as const;
type Tab = (typeof TABS)[number];

let snapshot: Snapshot;
let tab: Tab = "rules";
/** The rule being edited, and whether it is already in the profile. */
let editing: { rule: Rule; isNew: boolean } | undefined;
let importing: ImportResult | undefined;
let logEntries: LogEntry[] = [];
let logFilter = "";

function showMessage(text: string): void {
  const message = byId("message");
  message.textContent = text;
  message.hidden = text === "";
}

async function save(change: (draft: State) => void): Promise<void> {
  const draft = structuredClone(snapshot.state);
  change(draft);
  snapshot = await send({ type: "save", state: draft });
  showMessage("");
  render();
}

/** For buttons and switches, where a failure has no better place than the page message. */
function apply(change: (draft: State) => void): void {
  save(change).catch((error: Error) => {
    showMessage(error.message);
    render();
  });
}

function rulesOf(draft: State): Rule[] {
  return activeProfile(draft)?.rules ?? [];
}

function render(): void {
  renderHeader();
  renderProfiles();
  for (const name of TABS) {
    byId(`tab-${name}`).setAttribute("aria-selected", String(name === tab));
  }
  const panels = {
    rules: rulesPanel,
    log: logPanel,
    transfer: transferPanel,
    privacy: privacyPanel,
  };
  byId("panel").replaceChildren(...panels[tab]());
  byId("panel").setAttribute("aria-labelledby", `tab-${tab}`);
}

function renderHeader(): void {
  const { state, status } = snapshot;
  byId("count").textContent = state.paused
    ? "paused, no rule is in force"
    : `${status.active} active in ${activeProfile(state)?.name}`;
  byId("power").replaceChildren(
    toggle("Rules on", !state.paused, (on) =>
      apply((draft) => {
        draft.paused = !on;
      }),
    ),
  );
}

function renderProfiles(): void {
  const { state } = snapshot;
  byId("profiles").replaceChildren(
    ...state.profiles.map((profile) => {
      const isActive = profile.id === state.activeProfileId;
      return h(
        "li",
        {},
        h(
          "button",
          {
            type: "button",
            className: "profile",
            "aria-pressed": String(isActive),
            onclick: () => {
              editing = undefined;
              apply((draft) => {
                draft.activeProfileId = profile.id;
              });
            },
          },
          h("span", {}, profile.name),
          h("small", {}, String(profile.rules.length)),
        ),
      );
    }),
  );
}

function addProfile(): void {
  const names = new Set(snapshot.state.profiles.map((p) => p.name));
  let number = snapshot.state.profiles.length + 1;
  while (names.has(`Profile ${number}`)) {
    number += 1;
  }
  const profile: Profile = {
    id: newId(),
    name: `Profile ${number}`,
    rules: [],
  };
  tab = "rules";
  editing = undefined;
  apply((draft) => {
    draft.profiles.push(profile);
    draft.activeProfileId = profile.id;
  });
}

// Rules -------------------------------------------------------------------------------------

function rulesPanel(): HTMLElement[] {
  const { state } = snapshot;
  const profile = activeProfile(state);
  if (!profile) {
    return [];
  }
  const cards = profile.rules.map((rule, index) =>
    editing && !editing.isNew && editing.rule.id === rule.id
      ? h("li", { className: "card" }, formFor(editing.rule))
      : ruleCard(rule, index, profile.rules.length),
  );
  if (editing?.isNew) {
    cards.push(h("li", { className: "card" }, formFor(editing.rule)));
  }
  return [
    profileTools(profile),
    h("ol", { className: "rules" }, ...cards),
    ...(cards.length === 0
      ? [
          h(
            "p",
            { className: "empty" },
            "No rules yet. Add one below, or bring a file in under Import / export.",
          ),
        ]
      : []),
    ...(editing ? [] : [newRuleButtons()]),
  ];
}

function profileTools(profile: Profile): HTMLElement {
  const name = h("input", {
    value: profile.name,
    className: "profile-name",
    "aria-label": "Profile name",
    onchange: () =>
      apply((draft) => {
        const target = activeProfile(draft);
        if (target) {
          target.name = name.value;
        }
      }),
  });
  const last = snapshot.state.profiles.length === 1;
  const remove = h("button", {
    type: "button",
    className: "quiet",
    textContent: "Delete profile",
    disabled: last,
    title: last ? "At least one profile is needed" : "",
    onclick: () => {
      if (remove.textContent === "Delete profile") {
        remove.textContent = `Delete ${profile.rules.length} rules?`;
        return;
      }
      editing = undefined;
      apply((draft) => {
        draft.profiles = draft.profiles.filter((p) => p.id !== profile.id);
      });
    },
  });
  return h(
    "div",
    { className: "bar" },
    name,
    h("span", { className: "grow" }),
    remove,
  );
}

function newRuleButtons(): HTMLElement {
  return h(
    "div",
    { className: "add-rules" },
    h("span", { className: "muted" }, "Add rule:"),
    ...(["headers", "redirect", "block", "delay", "mock"] as const).map(
      (type) =>
        h("button", {
          type: "button",
          textContent: ACTION_LABELS[type],
          onclick: () => {
            editing = { rule: blankRule(type), isNew: true };
            render();
            byId("panel")
              .querySelector<HTMLInputElement>("form input")
              ?.focus();
          },
        }),
    ),
  );
}

function formFor(rule: Rule): HTMLFormElement {
  return ruleForm(
    rule,
    (next) => {
      const before = editing;
      editing = undefined;
      return save((draft) => {
        const rules = rulesOf(draft);
        const index = rules.findIndex((item) => item.id === next.id);
        if (index === -1) {
          rules.push(next);
        } else {
          rules[index] = next;
        }
      }).catch((error) => {
        editing = before;
        throw error;
      });
    },
    () => {
      editing = undefined;
      render();
    },
  );
}

function ruleCard(rule: Rule, index: number, total: number): HTMLElement {
  const problem = snapshot.status.problems[rule.id];
  const move = (offset: number) =>
    apply((draft) => {
      const rules = rulesOf(draft);
      const [item] = rules.splice(index, 1);
      if (item) {
        rules.splice(index + offset, 0, item);
      }
    });
  const button = (
    text: string,
    label: string,
    onclick: () => void,
    disabled = false,
  ) =>
    h("button", {
      type: "button",
      className: "quiet",
      textContent: text,
      "aria-label": `${label}: ${rule.name}`,
      title: label,
      disabled,
      onclick,
    });
  return h(
    "li",
    { className: `card rule ${rule.enabled ? "" : "off"}` },
    toggle(`Enable ${rule.name}`, rule.enabled, (on) =>
      apply((draft) => {
        const target = rulesOf(draft).find((item) => item.id === rule.id);
        if (target) {
          target.enabled = on;
        }
      }),
    ),
    h(
      "div",
      { className: "rule-text" },
      h(
        "div",
        { className: "rule-title" },
        h(
          "span",
          { className: `chip ${rule.action.type}` },
          ACTION_LABELS[rule.action.type],
        ),
        h("b", {}, rule.name),
      ),
      h("code", {}, describeScope(rule)),
      h("span", { className: "muted" }, describeAction(rule)),
      problem && h("span", { className: "problem" }, problem),
    ),
    h(
      "div",
      { className: "rule-tools" },
      button("↑", "Move up", () => move(-1), index === 0),
      button("↓", "Move down", () => move(1), index === total - 1),
      button("Edit", "Edit", () => {
        editing = { rule, isNew: false };
        render();
      }),
      button("Delete", "Delete", () =>
        apply((draft) => {
          const target = activeProfile(draft);
          if (target) {
            target.rules = target.rules.filter((item) => item.id !== rule.id);
          }
        }),
      ),
    ),
  );
}

// Log ---------------------------------------------------------------------------------------

function logPanel(): HTMLElement[] {
  const body = h("tbody");
  const empty = h("p", { className: "empty" });
  const fill = () => {
    const needle = logFilter.toLowerCase();
    const shown = logEntries.filter((entry) =>
      `${entry.ruleName} ${entry.url} ${entry.method}`
        .toLowerCase()
        .includes(needle),
    );
    body.replaceChildren(...shown.map(logRow));
    empty.hidden = shown.length > 0;
    empty.textContent = !snapshot.state.logging
      ? "The log is off."
      : logEntries.length > 0
        ? "No entry matches the filter."
        : "Nothing yet. Load a page that one of your rules matches.";
  };
  const filter = h("input", {
    type: "search",
    value: logFilter,
    placeholder: "Filter by rule or URL",
    "aria-label": "Filter the log",
    oninput: () => {
      logFilter = filter.value;
      fill();
    },
  });
  fill();
  return [
    h(
      "div",
      { className: "bar" },
      filter,
      h("span", { className: "grow" }),
      h(
        "span",
        { className: "inline" },
        "Record",
        toggle("Record the log", snapshot.state.logging, (on) => {
          if (!on) {
            logEntries = [];
          }
          apply((draft) => {
            draft.logging = on;
          });
        }),
      ),
      h("button", {
        type: "button",
        textContent: "Clear",
        onclick: async () => {
          await send({ type: "clear-log" });
          logEntries = [];
          render();
        },
      }),
    ),
    h(
      "div",
      { className: "scroll" },
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            ...["Time", "Rule", "Request", "Page", "Result"].map((text) =>
              h("th", { scope: "col" }, text),
            ),
          ),
        ),
        body,
      ),
    ),
    empty,
    h(
      "p",
      { className: "muted note" },
      "“Confirmed” means the browser reported the block or redirect, or the page wrapper applied the delay or mock. “Matched” means the request went out and the rule matches it; browsers do not report header changes back. Kept in memory until the browser closes, up to 300 entries.",
    ),
  ];
}

function logRow(entry: LogEntry): HTMLElement {
  return h(
    "tr",
    {},
    h("td", {}, new Date(entry.time).toLocaleTimeString()),
    h(
      "td",
      {},
      h(
        "span",
        { className: `chip ${entry.action}` },
        ACTION_LABELS[entry.action],
      ),
      ` ${entry.ruleName}`,
    ),
    h(
      "td",
      { className: "url", title: entry.url },
      h("b", {}, entry.method),
      ` ${entry.url}`,
    ),
    h("td", {}, entry.site || "-"),
    h("td", {}, entry.outcome),
  );
}

async function refreshLog(): Promise<void> {
  logEntries = await send({ type: "log" });
  if (tab === "log" && !byId("panel").contains(document.activeElement)) {
    render();
  }
}

// Import and export -------------------------------------------------------------------------

function download(profiles: Profile[], name: string): void {
  const url = URL.createObjectURL(
    new Blob([exportProfiles(profiles)], { type: "application/json" }),
  );
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function transferPanel(): HTMLElement[] {
  const { state } = snapshot;
  const active = activeProfile(state);
  const paste = h("textarea", {
    rows: 5,
    spellcheck: false,
    placeholder: "or paste the JSON here",
    "aria-label": "JSON to import",
  });
  const read = (text: string) => {
    try {
      importing = importText(text);
      showMessage("");
    } catch (error) {
      importing = undefined;
      showMessage((error as Error).message);
    }
    render();
  };
  const file = h("input", {
    type: "file",
    accept: ".json,application/json",
    "aria-label": "File to import",
    onchange: async () => {
      const chosen = file.files?.[0];
      if (chosen) {
        read(await chosen.text());
      }
    },
  });
  return [
    h(
      "div",
      { className: "card stack" },
      h("h2", {}, "Import"),
      h(
        "p",
        { className: "muted" },
        "Reads hushrule files and JSON exports from ModHeader and Requestly. Imported rules are added as new profiles and do nothing until you switch to one.",
      ),
      file,
      paste,
      h("button", {
        type: "button",
        className: "fit",
        textContent: "Read pasted JSON",
        onclick: () => read(paste.value),
      }),
      importing && importPreview(importing),
    ),
    h(
      "div",
      { className: "card stack" },
      h("h2", {}, "Export"),
      h(
        "p",
        { className: "muted" },
        "The file contains header values as you typed them, including tokens. Remove secrets before you share it.",
      ),
      h(
        "div",
        { className: "actions" },
        h("button", {
          type: "button",
          textContent: `Export "${active?.name}"`,
          onclick: () => active && download([active], "hushrule-profile.json"),
        }),
        h("button", {
          type: "button",
          textContent: "Export all profiles",
          onclick: () => download(state.profiles, "hushrule-profiles.json"),
        }),
      ),
    ),
  ];
}

function importPreview(result: ImportResult): HTMLElement {
  const count = result.profiles.reduce((sum, p) => sum + p.rules.length, 0);
  return h(
    "div",
    { className: "preview stack", id: "import-preview" },
    h(
      "b",
      {},
      `${result.format} file: ${count} rule${count === 1 ? "" : "s"} in ${result.profiles.length} profile${result.profiles.length === 1 ? "" : "s"}`,
    ),
    h(
      "ul",
      {},
      ...result.profiles.flatMap((profile) =>
        profile.rules.map((rule) =>
          h(
            "li",
            {},
            h(
              "span",
              { className: `chip ${rule.action.type}` },
              ACTION_LABELS[rule.action.type],
            ),
            ` ${rule.name}: ${describeAction(rule)}${rule.enabled ? "" : " (off)"}`,
          ),
        ),
      ),
    ),
    result.notes.length > 0 && h("b", {}, "Left out or changed"),
    result.notes.length > 0 &&
      h(
        "ul",
        { className: "problem" },
        ...result.notes.map((n) => h("li", {}, n)),
      ),
    h(
      "div",
      { className: "actions" },
      h("button", {
        type: "button",
        className: "primary",
        textContent: "Add to my profiles",
        disabled: count === 0,
        onclick: () => {
          importing = undefined;
          apply((draft) => {
            draft.profiles.push(...result.profiles);
          });
        },
      }),
      h("button", {
        type: "button",
        textContent: "Discard",
        onclick: () => {
          importing = undefined;
          render();
        },
      }),
    ),
  );
}

// Privacy -----------------------------------------------------------------------------------

function privacyPanel(): HTMLElement[] {
  const manifest = chrome.runtime.getManifest();
  const policy =
    (manifest.content_security_policy as { extension_pages?: string })
      ?.extension_pages ?? "";
  const { pageAccess } = snapshot.status;
  return [
    h(
      "div",
      { className: "card stack" },
      h("h2", {}, "Page access"),
      h(
        "div",
        { className: "inline" },
        toggle("Page access", pageAccess, setPageAccess),
        h(
          "span",
          {},
          pageAccess
            ? "On. Delay and mock rules run in the pages they apply to."
            : "Off. hushrule runs no code in any page.",
        ),
      ),
      h(
        "p",
        { className: "muted" },
        "Browsers have no network rule for delays or response bodies, so those two wrap fetch and XMLHttpRequest inside the page. That needs the scripting permission. Your browser may grant it without a prompt, because access to all sites was accepted at install. The pages involved can read the rules that apply to them. Reload open pages after changing this.",
      ),
    ),
    h(
      "div",
      { className: "card stack" },
      h("h2", {}, "What the browser enforces"),
      h(
        "p",
        {},
        "This policy is read from the installed manifest. connect-src 'none' makes the browser refuse fetch, XMLHttpRequest, WebSocket, EventSource and beacons from hushrule's own pages and background worker.",
      ),
      h("pre", { id: "policy" }, policy.split("; ").join(";\n")),
      h("p", {}, "Permissions in use:"),
      h(
        "pre",
        {},
        [
          ...(manifest.permissions ?? []),
          ...(manifest.host_permissions ?? []),
          ...(pageAccess ? ["scripting"] : []),
        ].join("\n"),
      ),
    ),
    h(
      "div",
      { className: "card stack" },
      h("h2", {}, "What it does not prove"),
      h(
        "ul",
        {},
        h(
          "li",
          {},
          "The policy does not cover opening a tab, or a redirect or header rule that sends a page's own request elsewhere. Extensions with these permissions could do either; hushrule's source does not, and its build check fails if navigation calls appear.",
        ),
        h(
          "li",
          {},
          "With page access on, the wrapper runs inside pages, where this policy does not apply. It passes the page's own calls through and starts none itself.",
        ),
        h(
          "li",
          {},
          "An update can change the policy. Compare the archive's SHA-256 with your own build before installing one.",
        ),
        h(
          "li",
          {},
          "Rules you write or import act on your traffic. Read a file's redirects before you activate it.",
        ),
      ),
    ),
  ];
}

function setPageAccess(on: boolean): void {
  // permissions.request must run directly in the click, before any await.
  const done = on
    ? chrome.permissions.request({ permissions: ["scripting"] })
    : send({ type: "drop-page-access" });
  Promise.resolve(done)
    .then(() => waitForPageAccess(on))
    .catch((error: Error) => showMessage(error.message))
    .finally(() => load());
}

/** The background worker applies the permission change on its own event. */
async function waitForPageAccess(on: boolean): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { status } = await send({ type: "get" });
    if (status.pageAccess === on) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Start -------------------------------------------------------------------------------------

async function load(): Promise<void> {
  snapshot = await send({ type: "get" });
  render();
}

function openTab(name: Tab): void {
  tab = name;
  showMessage("");
  render();
  if (name === "log") {
    void refreshLog();
  }
}

async function start(): Promise<void> {
  const { tab: wanted } = await chrome.storage.session.get("tab");
  tab = TABS.find((name) => name === wanted) ?? "rules";
  await chrome.storage.session.remove("tab");
  await load();
  await refreshLog();
  for (const name of TABS) {
    byId(`tab-${name}`).onclick = () => openTab(name);
  }
  byId("new-profile").onclick = addProfile;
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes.log) {
      void refreshLog();
    }
    const next = TABS.find((name) => name === changes.tab?.newValue);
    if (next) {
      void chrome.storage.session.remove("tab");
      openTab(next);
    }
  });
  // Picks up changes made in the popup, unless a rule is being edited here.
  chrome.storage.local.onChanged.addListener((changes) => {
    const same =
      JSON.stringify(changes.state?.newValue) ===
      JSON.stringify(snapshot.state);
    if (!editing && !same) {
      void load();
    }
  });
}

start().catch((error: Error) => showMessage(error.message));
