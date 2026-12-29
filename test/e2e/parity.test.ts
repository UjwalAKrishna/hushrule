import assert from "node:assert/strict";
import { test } from "node:test";
import { compileRules } from "../../src/compile.ts";
import { ruleMatches } from "../../src/match.ts";
import { filter, regex, rule } from "../helpers.ts";
import { FILTERS, URLS } from "../patterns.ts";
import { launch } from "./browser.ts";

test("our matcher agrees with the browser's", async () => {
  // testMatchOutcome is only available to unpacked builds with this extra permission.
  const hush = await launch({
    extraPermissions: ["declarativeNetRequestFeedback"],
  });
  try {
    const rules = [
      ...FILTERS.map((value) =>
        rule({ type: "block" }, { match: filter(value) }),
      ),
      ...["^https://.*\\.js$", "API", "items\\d?$"].map((value) =>
        rule({ type: "block" }, { match: regex(value) }),
      ),
      rule({ type: "block" }, { sites: ["example.com"] }),
      rule({ type: "block" }, { sites: ["page.test"] }),
      rule({ type: "block" }, { resourceTypes: ["script"] }),
    ];
    const requests = URLS.flatMap((url) =>
      (
        [
          ["main_frame", undefined],
          ["script", "https://page.test"],
          ["xmlhttprequest", "https://sub.example.com"],
        ] as const
      ).map(([type, initiator]) => ({ url, type, initiator, method: "get" })),
    );
    for (const item of rules) {
      const expected = await hush.worker.evaluate(
        async ({ addRules, list }) => {
          const existing = await chrome.declarativeNetRequest.getDynamicRules();
          await chrome.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: existing.map((r) => r.id),
            addRules,
          });
          return Promise.all(
            list.map(async (request) => {
              const { matchedRules } =
                await chrome.declarativeNetRequest.testMatchOutcome(
                  request as chrome.declarativeNetRequest.TestMatchRequestDetails,
                );
              return matchedRules.length > 0;
            }),
          );
        },
        { addRules: compileRules([item]).rules, list: requests },
      );
      requests.forEach((request, index) => {
        assert.equal(
          ruleMatches(item, request),
          expected[index],
          `${JSON.stringify(item.match)} sites=${item.sites} on ${request.type} ${request.url}`,
        );
      });
    }
  } finally {
    await hush.close();
  }
});
