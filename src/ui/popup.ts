import { type Snapshot, send } from "../messages.ts";
import { activeProfile, type State } from "../model.ts";
import { ACTION_LABELS, describeScope } from "./describe.ts";
import { byId, h, toggle } from "./dom.ts";

function countText({ state, status }: Snapshot): string {
  return state.paused ? "paused" : `${status.active} active`;
}

function render(snapshot: Snapshot): void {
  const { state, status } = snapshot;
  const save = (change: (draft: State) => void) => {
    const draft = structuredClone(state);
    change(draft);
    send({ type: "save", state: draft }).then(render, showError);
  };

  byId("count").textContent = countText(snapshot);
  byId("power").replaceChildren(
    toggle("Rules on", !state.paused, (on) =>
      save((draft) => {
        draft.paused = !on;
      }),
    ),
  );

  const select = byId<HTMLSelectElement>("profile");
  select.replaceChildren(
    ...state.profiles.map((profile) =>
      h("option", {
        value: profile.id,
        textContent: profile.name,
        selected: profile.id === state.activeProfileId,
      }),
    ),
  );
  select.onchange = () =>
    save((draft) => {
      draft.activeProfileId = select.value;
    });

  const rules = activeProfile(state)?.rules ?? [];
  byId("rules").replaceChildren(
    ...rules.map((rule) =>
      h(
        "li",
        {},
        toggle(rule.name, rule.enabled, (on) =>
          save((draft) => {
            const target = activeProfile(draft)?.rules.find(
              (item) => item.id === rule.id,
            );
            if (target) {
              target.enabled = on;
            }
          }),
        ),
        h(
          "div",
          { className: "rule-text" },
          h("b", {}, rule.name),
          h(
            "span",
            { className: status.problems[rule.id] ? "problem" : "muted" },
            status.problems[rule.id] ??
              `${ACTION_LABELS[rule.action.type]} · ${describeScope(rule)}`,
          ),
        ),
      ),
    ),
  );
  if (rules.length === 0) {
    byId("rules").append(
      h("li", { className: "muted" }, "No rules in this profile yet."),
    );
  }
}

function showError(error: Error): void {
  byId("count").textContent = error.message;
}

async function openEditor(tab: string): Promise<void> {
  await chrome.storage.session.set({ tab });
  await chrome.runtime.openOptionsPage();
  window.close();
}

byId("edit").onclick = () => void openEditor("rules");
byId("log").onclick = () => void openEditor("log");
send({ type: "get" }).then(render, showError);
