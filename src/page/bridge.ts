// Runs in the extension's isolated world. Passes the delay and mock rules for this site to
// hook.ts and reports which rule was used. Registered only while page access is on.
(() => {
  type Reply = import("../messages.ts").Reply<
    import("../messages.ts").PageRule[] | null
  >;

  let rules: string | undefined;
  const publish = () => {
    if (rules !== undefined) {
      document.dispatchEvent(
        new CustomEvent("hushrule:rules", { detail: rules }),
      );
    }
  };

  document.addEventListener("hushrule:hello", publish);
  document.addEventListener("hushrule:hit", (event) => {
    const { detail } = event as CustomEvent<unknown>;
    if (typeof detail !== "string") {
      return;
    }
    const [ruleId, method, url] = detail.split("\n");
    chrome.runtime
      .sendMessage({ type: "page-hit", ruleId, method, url })
      .catch(() => undefined);
  });

  chrome.runtime.sendMessage({ type: "page-rules" }).then(
    (reply: Reply) => {
      rules = JSON.stringify(reply.ok ? (reply.value ?? []) : []);
      publish();
    },
    () => {
      rules = "[]";
      publish();
    },
  );
})();
