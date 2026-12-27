// Runs in the page's own world and wraps fetch and XMLHttpRequest to delay or answer calls.
// It never starts a request of its own. Registered only while page access is on.
(() => {
  type PageRule = import("../messages.ts").PageRule;
  type MockRule = Extract<PageRule, { type: "mock" }>;
  interface Plan {
    delay: number;
    mock: MockRule | undefined;
  }

  /** How long early requests wait for the rules before they are let through. */
  const RULES_TIMEOUT_MS = 2000;
  const NO_BODY = new Set([204, 205, 304]);

  let rules: PageRule[] | undefined;
  let announce: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const giveUp = setTimeout(() => {
    rules ??= [];
    announce();
  }, RULES_TIMEOUT_MS);

  document.addEventListener("hushrule:rules", (event) => {
    try {
      rules = JSON.parse((event as CustomEvent<string>).detail) as PageRule[];
    } catch {
      rules = [];
    }
    clearTimeout(giveUp);
    announce();
  });
  document.dispatchEvent(new CustomEvent("hushrule:hello"));

  function absolute(input: string): string | undefined {
    try {
      return new URL(input, document.baseURI).href;
    } catch {
      return undefined;
    }
  }

  /** Picks the first delay rule and the first mock rule that match, and logs both. */
  function planFor(url: string | undefined, method: string): Plan {
    const plan: Plan = { delay: 0, mock: undefined };
    if (!url || !/^https?:/.test(url)) {
      return plan;
    }
    for (const rule of rules ?? []) {
      const taken = rule.type === "delay" ? plan.delay > 0 : plan.mock;
      if (taken || !new RegExp(rule.source, "i").test(url)) {
        continue;
      }
      if (rule.type === "delay") {
        plan.delay = rule.ms;
      } else {
        plan.mock = rule;
      }
      document.dispatchEvent(
        new CustomEvent("hushrule:hit", {
          detail: [rule.id, method, url].join("\n"),
        }),
      );
    }
    return plan;
  }

  function mockHeaders(rule: MockRule): [string, string][] {
    return rule.contentType ? [["content-type", rule.contentType]] : [];
  }

  function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  const nativeFetch = window.fetch;
  window.fetch = async function fetch(input, init) {
    if (!rules) {
      await ready;
    }
    const request = input instanceof Request ? input : undefined;
    const url = absolute(request ? request.url : String(input));
    const method = String(
      init?.method ?? request?.method ?? "GET",
    ).toUpperCase();
    const plan = planFor(url, method);
    const signal = init?.signal ?? request?.signal;
    if (plan.delay > 0) {
      await wait(plan.delay, signal);
    }
    if (!plan.mock) {
      return nativeFetch.call(window, input, init);
    }
    signal?.throwIfAborted();
    const { status, body } = plan.mock;
    const response = new Response(NO_BODY.has(status) ? null : body, {
      status,
      headers: mockHeaders(plan.mock),
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };

  interface Call {
    method: string;
    url: string | undefined;
    async: boolean;
    /** Waiting to be sent or answered. An abort or a new open() ends the wait. */
    held: boolean;
    mocked: boolean;
  }
  const MOCKED_PROPERTIES = [
    "readyState",
    "status",
    "statusText",
    "response",
    "responseText",
    "responseXML",
    "responseURL",
    "getResponseHeader",
    "getAllResponseHeaders",
  ];
  const calls = new WeakMap<XMLHttpRequest, Call>();
  const { open, send, abort } = XMLHttpRequest.prototype;

  function clearMock(xhr: XMLHttpRequest): void {
    for (const name of MOCKED_PROPERTIES) {
      Reflect.deleteProperty(xhr, name);
    }
  }

  function mockBody(xhr: XMLHttpRequest, rule: MockRule, body: string) {
    switch (xhr.responseType) {
      case "json":
        try {
          return JSON.parse(body);
        } catch {
          return null;
        }
      case "arraybuffer":
        return new TextEncoder().encode(body).buffer;
      case "blob":
        return new Blob([body], { type: rule.contentType });
      case "document":
        return parseDocument(rule, body);
      default:
        return body;
    }
  }

  function parseDocument(rule: MockRule, body: string): Document | null {
    const type = rule.contentType.split(";")[0]?.trim() ?? "";
    return type === "text/html" || /[/+]xml$/.test(type)
      ? new DOMParser().parseFromString(
          body,
          type === "text/html" ? "text/html" : "application/xml",
        )
      : null;
  }

  function answer(xhr: XMLHttpRequest, call: Call, rule: MockRule): void {
    const body = NO_BODY.has(rule.status) ? "" : rule.body;
    const headers = mockHeaders(rule);
    const isText = xhr.responseType === "" || xhr.responseType === "text";
    const response = mockBody(xhr, rule, body);
    const set = (name: string, descriptor: PropertyDescriptor) =>
      Object.defineProperty(xhr, name, { configurable: true, ...descriptor });
    call.mocked = true;
    set("readyState", { value: 4 });
    set("status", { value: rule.status });
    set("statusText", { value: "" });
    set("responseURL", { value: call.url });
    set("response", { value: response });
    set("responseText", {
      get() {
        if (!isText) {
          throw new DOMException(
            "responseText is only available for text responses",
            "InvalidStateError",
          );
        }
        return body;
      },
    });
    set("responseXML", {
      get: () => (isText ? parseDocument(rule, body) : response),
    });
    set("getResponseHeader", {
      value: (name: string) =>
        headers.find(([key]) => key === String(name).toLowerCase())?.[1] ??
        null,
    });
    set("getAllResponseHeaders", {
      value: () => headers.map(([k, v]) => `${k}: ${v}\r\n`).join(""),
    });
    const size = new TextEncoder().encode(body).length;
    const progress = { lengthComputable: true, loaded: size, total: size };
    xhr.dispatchEvent(new Event("readystatechange"));
    xhr.dispatchEvent(new ProgressEvent("load", progress));
    xhr.dispatchEvent(new ProgressEvent("loadend", progress));
  }

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    clearMock(this);
    calls.set(this, {
      method: String(method).toUpperCase(),
      url: absolute(String(url)),
      async: rest.length === 0 || Boolean(rest[0]),
      held: false,
      mocked: false,
    });
    return Reflect.apply(open, this, [method, url, ...rest]);
  } as typeof open;

  XMLHttpRequest.prototype.send = function (body) {
    const call = calls.get(this);
    // Synchronous requests cannot be held or answered without blocking the page.
    if (!call?.async || call.held || call.mocked) {
      send.call(this, body);
      return;
    }
    const run = (plan: Plan) => {
      if (plan.mock) {
        answer(this, call, plan.mock);
      } else {
        send.call(this, body);
      }
    };
    if (rules) {
      const plan = planFor(call.url, call.method);
      if (plan.delay === 0 && !plan.mock) {
        send.call(this, body);
        return;
      }
      hold(this, call, plan, run);
      return;
    }
    call.held = true;
    ready.then(() => {
      if (calls.get(this) === call && call.held) {
        hold(this, call, planFor(call.url, call.method), run);
      }
    });
  };

  function hold(
    xhr: XMLHttpRequest,
    call: Call,
    plan: Plan,
    run: (plan: Plan) => void,
  ): void {
    call.held = true;
    setTimeout(() => {
      if (calls.get(xhr) === call && call.held) {
        call.held = false;
        run(plan);
      }
    }, plan.delay);
  }

  XMLHttpRequest.prototype.abort = function () {
    const call = calls.get(this);
    if (call?.held) {
      call.held = false;
      this.dispatchEvent(new ProgressEvent("abort"));
      this.dispatchEvent(new ProgressEvent("loadend"));
    }
    if (call?.mocked) {
      call.mocked = false;
      clearMock(this);
    }
    abort.call(this);
  };
})();
