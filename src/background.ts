import { compileRules, pagePatterns } from "./compile.ts";
import { attribute, LOG_LIMIT, logEntry, type NetworkEvent } from "./log.ts";
import { matchSource, type RequestInfo, ruleMatches } from "./match.ts";
import type {
  PageMessage,
  PageRule,
  Reply,
  Snapshot,
  UiMessage,
} from "./messages.ts";
import {
  activeProfile,
  defaultState,
  isPageAction,
  type LogEntry,
  parseState,
  type Rule,
  type State,
  type Status,
  usesCaptures,
} from "./model.ts";

const PAGE_SCRIPTS = ["bridge", "hook"];
const PAGE_ACCESS = { permissions: ["scripting" as const] };

interface Live extends Snapshot {
  /** Enabled rules of the active profile that the browser accepted. */
  inForce: Rule[];
}

let live: Promise<Live> | undefined;

async function readState(): Promise<State> {
  const { state } = await chrome.storage.local.get("state");
  if (state === undefined) {
    const fresh = defaultState();
    await chrome.storage.local.set({ state: fresh });
    return fresh;
  }
  return parseState(state);
}

async function checkRegexes(
  rules: Rule[],
  problems: Record<string, string>,
): Promise<void> {
  for (const rule of rules) {
    if (rule.match.kind !== "regex" || !rule.match.value) {
      continue;
    }
    const result = await chrome.declarativeNetRequest.isRegexSupported({
      regex: rule.match.value,
      isCaseSensitive: false,
      requireCapturing: usesCaptures(rule),
    });
    if (!result.isSupported) {
      problems[rule.id] =
        result.reason === "memoryLimitExceeded"
          ? "The browser rejects this regular expression because it is too large."
          : "The browser does not support this regular expression (RE2 syntax only).";
    }
  }
}

/** Installs the rules. If the browser rejects one, that rule is reported and left out. */
async function installNetworkRules(
  rules: Rule[],
  problems: Record<string, string>,
): Promise<void> {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  for (;;) {
    const accepted = rules.filter((rule) => !problems[rule.id]);
    const { rules: addRules, owners } = compileRules(accepted);
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds,
        addRules,
      });
      return;
    } catch (error) {
      const message = (error as Error).message;
      const owner = owners[Number(/\bid (\d+)/.exec(message)?.[1]) - 1];
      if (owner === undefined) {
        await chrome.declarativeNetRequest.updateDynamicRules({
          removeRuleIds,
        });
        for (const rule of accepted) {
          problems[rule.id] = message;
        }
        return;
      }
      problems[owner] = message;
    }
  }
}

async function installPageScripts(rules: Rule[]): Promise<void> {
  const registered = await chrome.scripting.getRegisteredContentScripts();
  if (registered.length > 0) {
    await chrome.scripting.unregisterContentScripts({
      ids: registered.map((script) => script.id),
    });
  }
  if (rules.length === 0) {
    return;
  }
  const matches = pagePatterns(rules);
  await chrome.scripting.registerContentScripts(
    PAGE_SCRIPTS.map((id) => ({
      id,
      js: [`page/${id}.js`],
      matches,
      allFrames: true,
      runAt: "document_start",
      world: id === "hook" ? "MAIN" : "ISOLATED",
      persistAcrossSessions: false,
    })),
  );
}

async function showBadge(state: State, status: Status): Promise<void> {
  const profile = activeProfile(state)?.name ?? "";
  const problems = Object.keys(status.problems).length;
  const text = state.paused ? "off" : status.active ? `${status.active}` : "";
  const title = state.paused
    ? "hushrule: paused"
    : `hushrule: ${status.active} rule${status.active === 1 ? "" : "s"} active in "${profile}"${
        problems ? `, ${problems} not in force` : ""
      }`;
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  await chrome.action.setBadgeBackgroundColor({
    color: state.paused ? "#5b6472" : problems ? "#a3480b" : "#5b3fd6",
  });
  await chrome.action.setTitle({ title });
}

async function apply(state: State): Promise<Live> {
  const pageAccess = await chrome.permissions.contains(PAGE_ACCESS);
  const enabled = state.paused
    ? []
    : (activeProfile(state)?.rules.filter((rule) => rule.enabled) ?? []);
  const problems: Record<string, string> = {};
  const network = enabled.filter((rule) => !isPageAction(rule.action));
  const page = enabled.filter((rule) => isPageAction(rule.action));
  await checkRegexes(network, problems);
  await installNetworkRules(network, problems);
  if (pageAccess) {
    await installPageScripts(page);
  } else {
    for (const rule of page) {
      problems[rule.id] =
        "Delay and mock rules need page access, which is off. Turn it on under Privacy.";
    }
  }
  const inForce = enabled.filter((rule) => !problems[rule.id]);
  const status = { active: inForce.length, problems, pageAccess };
  await showBadge(state, status);
  return { state, status, inForce };
}

/** Runs state changes one after another so two saves cannot interleave. */
function update(next: () => Promise<State>): Promise<Live> {
  const previous = live;
  const current = (async () => {
    await previous?.catch(() => undefined);
    return apply(await next());
  })();
  live = current;
  current.catch(() => {
    if (live === current) {
      live = undefined;
    }
  });
  return current;
}

function current(): Promise<Live> {
  return live ?? update(readState);
}

async function save(input: unknown): Promise<Snapshot> {
  const state = parseState(input);
  const { status } = await update(async () => {
    await chrome.storage.local.set({ state });
    return state;
  });
  if (!state.logging) {
    await clearLog();
  }
  return { state, status };
}

let pending: LogEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> = Promise.resolve();

function record(entries: LogEntry[]): void {
  if (entries.length === 0) {
    return;
  }
  pending.push(...entries);
  if (flushTimer !== undefined) {
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    writing = writing.then(flushLog, flushLog);
  }, 100);
}

async function flushLog(): Promise<void> {
  const batch = pending.reverse();
  pending = [];
  const log = [...batch, ...(await readLog())].slice(0, LOG_LIMIT);
  await chrome.storage.session.set({ log });
}

async function readLog(): Promise<LogEntry[]> {
  const { log } = await chrome.storage.session.get("log");
  return Array.isArray(log) ? (log as LogEntry[]) : [];
}

async function clearLog(): Promise<void> {
  pending = [];
  await chrome.storage.session.remove("log");
}

interface ObservedRequest {
  url: string;
  method: string;
  type: string;
  initiator?: string | undefined;
  /** Firefox reports the initiating page here. */
  originUrl?: string | undefined;
}

function observe(details: ObservedRequest, event: NetworkEvent): void {
  const time = Date.now();
  void current().then(({ state, inForce }) => {
    if (!state.logging || inForce.length === 0) {
      return;
    }
    const request: RequestInfo = {
      url: details.url,
      method: details.method,
      type: details.type,
      initiator: details.initiator ?? details.originUrl,
    };
    record(attribute(inForce, request, event, time));
  });
}

function pageRulesFor(rules: Rule[], page: string): PageRule[] {
  return rules.flatMap((rule): PageRule[] => {
    const { action } = rule;
    const inScope = ruleMatches(
      { ...rule, match: { kind: "filter", value: "" } },
      { url: page, method: "GET", type: "xmlhttprequest", initiator: page },
    );
    if (!inScope || (action.type !== "delay" && action.type !== "mock")) {
      return [];
    }
    return [{ id: rule.id, source: matchSource(rule.match), ...action }];
  });
}

async function answerPage(
  message: PageMessage,
  page: string,
): Promise<PageRule[] | null> {
  const { state, inForce } = await current();
  if (message.type === "page-rules") {
    return pageRulesFor(inForce, page);
  }
  // The page can forge this message, so it is only accepted when the rule really matches.
  const { ruleId, url, method } = message;
  const rule = inForce.find((item) => item.id === ruleId);
  if (
    state.logging &&
    rule &&
    isPageAction(rule.action) &&
    typeof url === "string" &&
    /^[A-Za-z]{1,16}$/.test(String(method))
  ) {
    const request: RequestInfo = {
      url: url,
      method: method.toUpperCase(),
      type: "xmlhttprequest",
      initiator: page,
    };
    if (ruleMatches(rule, request)) {
      record([logEntry(rule, request, "confirmed", Date.now())]);
    }
  }
  return null;
}

async function answerUi(message: UiMessage): Promise<unknown> {
  switch (message.type) {
    case "get": {
      const { state, status } = await current();
      return { state, status };
    }
    case "save":
      return save(message.state);
    case "log":
      return readLog();
    case "clear-log":
      return clearLog().then(() => null);
    case "drop-page-access":
      if (await chrome.permissions.contains(PAGE_ACCESS)) {
        await installPageScripts([]);
        await chrome.permissions.remove(PAGE_ACCESS);
      }
      return null;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const ownPage = sender.url?.startsWith(chrome.runtime.getURL("")) ?? false;
  const fromPage =
    message?.type === "page-rules" || message?.type === "page-hit";
  if (ownPage === fromPage) {
    return false;
  }
  const origin = sender.origin ?? sender.url ?? "";
  const answer = fromPage
    ? answerPage(message as PageMessage, origin)
    : answerUi(message as UiMessage);
  answer.then(
    (value) => respond({ ok: true, value } satisfies Reply<unknown>),
    (error: Error) =>
      respond({ ok: false, error: error.message } satisfies Reply<unknown>),
  );
  return true;
});

const everywhere = { urls: ["<all_urls>"] };
chrome.webRequest.onSendHeaders.addListener(
  (details) => observe(details, { kind: "sent" }),
  everywhere,
);
chrome.webRequest.onBeforeRedirect.addListener(
  (details) =>
    observe(details, { kind: "redirected", to: details.redirectUrl }),
  everywhere,
);
chrome.webRequest.onErrorOccurred.addListener(
  (details) => observe(details, { kind: "failed", error: details.error }),
  everywhere,
);

const refresh = () => void update(readState);
chrome.runtime.onInstalled.addListener(refresh);
chrome.runtime.onStartup.addListener(refresh);
chrome.permissions.onAdded.addListener(refresh);
chrome.permissions.onRemoved.addListener(refresh);

// Keeps profiles out of reach of the page bridge where the browser supports it.
void chrome.storage.local.setAccessLevel?.({
  accessLevel: "TRUSTED_CONTEXTS",
});
