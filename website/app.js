import { filterToRegexSource } from "./matcher.js?v=1";

const status = document.querySelector("#status");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = matchMedia("(hover: hover) and (pointer: fine)");

/** Fallback for browsers that refuse the asynchronous clipboard API. */
function copyWithSelection(source) {
  getSelection().selectAllChildren(source);
  const copied = document.execCommand("copy");
  if (copied) getSelection().removeAllRanges();
  return copied;
}

async function copy(source) {
  try {
    await navigator.clipboard.writeText(source.textContent);
    return true;
  } catch {
    return copyWithSelection(source);
  }
}

for (const button of document.querySelectorAll("button[data-copy]")) {
  let reset = 0;
  button.addEventListener("click", async () => {
    const copied = await copy(document.getElementById(button.dataset.copy));
    button.textContent = copied ? "Copied" : "Press Ctrl+C";
    status.textContent = copied
      ? "Copied to the clipboard"
      : "The text is selected. Copy it with your keyboard.";
    clearTimeout(reset);
    reset = setTimeout(() => {
      button.textContent = "Copy";
      status.textContent = "";
    }, 2000);
  });
}

/** Turns stacked panels into tabs. Without JavaScript all panels stay visible. */
function startTabs(root) {
  const panels = [...root.querySelectorAll(".panel")];
  const list = document.createElement("div");
  list.className = "tablist";
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "Install options");
  const tabs = panels.map((panel) => {
    const heading = panel.querySelector("h3");
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = `${panel.id}-tab`;
    tab.textContent = heading.textContent;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    heading.hidden = true;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    return tab;
  });
  const select = (index) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  };
  tabs.forEach((tab, i) => tab.addEventListener("click", () => select(i)));
  list.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = (tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length;
    select(next);
    tabs[next].focus();
  });
  list.append(...tabs);
  root.prepend(list);
  select(0);
}
document.querySelectorAll("[data-tabs]").forEach(startTabs);

/** The filter box. */
function startMatcher() {
  const input = document.querySelector("#filter");
  const update = () => {
    const regex = new RegExp(filterToRegexSource(input.value.trim()), "i");
    for (const item of document.querySelectorAll("#urls li")) {
      const matches = regex.test(item.textContent);
      item.classList.toggle("match", matches);
      item.dataset.result = matches ? "match" : "no match";
    }
  };
  input.addEventListener("input", update);
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.addEventListener("click", () => {
      input.value = button.dataset.filter;
      update();
    });
  }
  update();
}
startMatcher();

/** Scroll progress, the condensed header and the fade-and-rise of sections. */
function startScroll() {
  const header = document.querySelector(".site-header");
  const progress = document.querySelector(".progress");
  const pending = new Set();
  const reveal = (element) => {
    if (pending.delete(element)) element.classList.replace("pending", "shown");
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) reveal(entry.target);
    },
    { rootMargin: "0px 0px -10% 0px" },
  );
  if (!calm.matches) {
    for (const element of document.querySelectorAll("[data-reveal]")) {
      if (element.getBoundingClientRect().top < innerHeight) continue;
      element.style.setProperty("--order", [...element.parentElement.children].indexOf(element) % 3);
      element.classList.add("pending");
      pending.add(element);
      observer.observe(element);
    }
  }
  let queued = false;
  const update = () => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.setProperty("--progress", max > 0 ? Math.min(scrollY / max, 1) : 0);
    header.classList.toggle("condensed", scrollY > 24);
    // A jump (anchor link, End key) can pass an element without it ever intersecting.
    for (const element of pending) {
      if (element.getBoundingClientRect().bottom < 0) reveal(element);
    }
  };
  addEventListener("scroll", () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  update();
}
startScroll();

/** Tilts the hero figure and moves the light on cards with the pointer. */
function startPointer() {
  const gate = document.querySelector("#gate");
  gate.addEventListener("pointermove", (event) => {
    if (calm.matches || !finePointer.matches) return;
    const box = gate.getBoundingClientRect();
    gate.style.setProperty("--ry", `${((event.clientX - box.left) / box.width - 0.5) * 7}deg`);
    gate.style.setProperty("--rx", `${((event.clientY - box.top) / box.height - 0.5) * -7}deg`);
  });
  gate.addEventListener("pointerleave", () => {
    gate.style.setProperty("--ry", "0deg");
    gate.style.setProperty("--rx", "0deg");
  });
  for (const card of document.querySelectorAll(".card")) {
    card.addEventListener("pointermove", (event) => {
      const box = card.getBoundingClientRect();
      card.style.setProperty("--x", `${event.clientX - box.left}px`);
      card.style.setProperty("--y", `${event.clientY - box.top}px`);
    });
  }
  // The lanes only run while they can be seen.
  new IntersectionObserver(([entry]) => {
    gate.classList.toggle("running", entry.isIntersecting);
  }).observe(gate);
}
startPointer();
