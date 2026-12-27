type Child = Node | string | false | null | undefined;
type Props = Record<string, unknown>;

/** Creates an element. Text is always set as text, never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) {
      continue;
    }
    if (key.startsWith("on") && typeof value === "function") {
      element.addEventListener(key.slice(2), value as EventListener);
    } else if (key in element && !key.includes("-")) {
      Reflect.set(element, key, value);
    } else {
      element.setAttribute(key, String(value));
    }
  }
  element.append(...children.filter((c): c is Node | string => Boolean(c)));
  return element;
}

export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`missing element #${id}`);
  }
  return element as T;
}

export function toggle(
  label: string,
  checked: boolean,
  onchange: (checked: boolean) => void,
): HTMLElement {
  const input = h("input", {
    type: "checkbox",
    role: "switch",
    checked,
    "aria-label": label,
    onchange: () => onchange(input.checked),
  });
  return h("label", { className: "switch" }, input, h("span"));
}
