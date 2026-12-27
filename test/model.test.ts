import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultState,
  normaliseSite,
  parseRule,
  parseState,
  ValidationError,
} from "../src/model.ts";
import { filter, regex, rule, setHeader, stateWith } from "./helpers.ts";

const rejects = (value: unknown, message: RegExp) =>
  assert.throws(
    () => parseRule(value),
    (error) => error instanceof ValidationError && message.test(error.message),
  );

test("sites are reduced to a host name", () => {
  assert.equal(normaliseSite(" https://App.Test:8080/x?y "), "app.test");
  assert.equal(normaliseSite("*.example.com"), "example.com");
  assert.equal(normaliseSite("localhost:3000"), "localhost");
  assert.equal(normaliseSite("münchen.de"), "xn--mnchen-3ya.de");
  assert.throws(() => normaliseSite("a*b.com"), ValidationError);
  assert.throws(() => normaliseSite(""), ValidationError);
});

test("header rules reject bad names, line breaks and unsupported appends", () => {
  rejects(rule(setHeader("Bad Name", "1")), /not a valid header name/);
  rejects(rule(setHeader("X-A", "1\r\nX-B: 2")), /line break/);
  rejects(rule({ type: "headers", changes: [] }), /at least one/);
  rejects(
    rule({
      type: "headers",
      changes: [
        { target: "request", operation: "append", name: "X-A", value: "1" },
      ],
    }),
    /do not allow appending/,
  );
});

test("redirect targets must be http or https", () => {
  const to = (target: string) =>
    rule({ type: "redirect", to: target }, { match: filter("a") });
  rejects(to("javascript:alert(1)"), /full http or https URL/);
  rejects(to("data:text/html,x"), /full http or https URL/);
  rejects(to("/local"), /full http or https URL/);
  assert.ok(parseRule(to("http://localhost:3000/\\1")));
  rejects(rule({ type: "redirect", to: "http://a.test/" }), /URL match/);
});

test("a block rule cannot match everything", () => {
  rejects(rule({ type: "block" }), /needs a URL match/);
  assert.ok(parseRule(rule({ type: "block" }, { sites: ["a.test"] })));
});

test("patterns are checked", () => {
  const block = (match: unknown) => ({ ...rule({ type: "block" }), match });
  rejects(block(regex("(")), /regular expression is not valid/);
  rejects(block(filter("||*.a.test")), /cannot start/);
  rejects(block(filter("ü")), /ASCII/);
  rejects(block({ kind: "glob", value: "a" }), /match kind/);
});

test("delay and mock limits", () => {
  rejects(rule({ type: "delay", ms: 60_001 }), /from 1 to 60000/);
  rejects(rule({ type: "delay", ms: Number.NaN }), /whole number/);
  const mock = { type: "mock", contentType: "text/plain", body: "" } as const;
  rejects(rule({ ...mock, status: 101 }), /from 200 to 599/);
  assert.ok(parseRule(rule({ ...mock, status: 503 })));
});

test("state survives a round trip through JSON", () => {
  const state = stateWith(rule(setHeader("X-A", "1")));
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(state))), state);
  assert.deepEqual(parseState(defaultState()).profiles.length, 1);
});

test("damaged state is refused and a missing active profile falls back", () => {
  assert.throws(() => parseState({ schema: 2 }), ValidationError);
  assert.throws(() => parseState({ schema: 1, profiles: [] }), ValidationError);
  const twice = rule({ type: "delay", ms: 1 });
  assert.throws(() => parseState(stateWith(twice, twice)), /share an id/);
  const state = defaultState();
  assert.equal(
    parseState({ ...state, activeProfileId: "gone" }).activeProfileId,
    state.profiles[0]?.id,
  );
});
