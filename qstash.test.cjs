const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const source = name => readFileSync(`${__dirname}/src/app/lib/${name}.js`, "utf8");
const moduleUrl = text => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;
const configModule = import(moduleUrl(source("qstashConfig")));
const qstashModule = import(moduleUrl(source("qstash")
  .replace('"@upstash/qstash"', JSON.stringify(moduleUrl("export class Receiver {}")))
  .replace('"./qstashConfig"', JSON.stringify(moduleUrl(source("qstashConfig"))))
  .replace('"./diagnostics"', JSON.stringify(moduleUrl(source("diagnostics"))))));

function isolate() {
  const env = { ...process.env }, fetch = global.fetch, log = console.log, info = console.info, error = console.error;
  for (const key of Object.keys(process.env)) if (key.startsWith("QSTASH_")) delete process.env[key];
  const logs = [];
  console.log = console.info = console.error = (...args) => logs.push(args);
  return { logs, restore() {
    global.fetch = fetch; console.log = log; console.info = info; console.error = error;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  } };
}

test("Quickstart QSTASH_URL selects EU; explicit overrides and stale region conflicts are validated", async () => {
  const state = isolate();
  try {
    const { getQstashBaseUrl, normalizeQstashOrigin, requireQstashValue } = await configModule;
    assert.equal(getQstashBaseUrl(), "https://qstash-eu-central-1.upstash.io");
    process.env.QSTASH_URL = ' "https://qstash-eu-central-1.upstash.io/" ';
    assert.equal(getQstashBaseUrl(), "https://qstash-eu-central-1.upstash.io");
    process.env.QSTASH_BASE_URL = "https://qstash.upstash.io";
    assert.equal(getQstashBaseUrl(), "https://qstash.upstash.io");
    process.env.QSTASH_BASE_URL = "https://qstash-us-east-1.upstash.io";
    assert.throws(getQstashBaseUrl, /different regions/);
    for (const bad of ['https:\\://www\\.parentingguide.in', '[https://example.com](https://example.com)', 'https://example.com/api/qstash/', 'https://user:password@example.com', 'https://example.com?secret=value']) {
      assert.throws(() => normalizeQstashOrigin(bad, "QSTASH_TARGET_URL"), /QSTASH_TARGET_URL/);
    }
    process.env.QSTASH_TOKEN = ' "opaque-token=" ';
    assert.equal(requireQstashValue("QSTASH_TOKEN"), "opaque-token=");
    process.env.QSTASH_TOKEN = "split\ntoken";
    assert.throws(() => requireQstashValue("QSTASH_TOKEN"), /whitespace/);
  } finally { state.restore(); }
});

test("publish uses the Quickstart region, keeps timestamp/recipient identifiers, and reports authentication rejection safely", async () => {
  const state = isolate();
  try {
    process.env.QSTASH_URL = "https://qstash-eu-central-1.upstash.io";
    process.env.QSTASH_TOKEN = "private-test-qstash-token=";
    const { publishScheduled } = await qstashModule;
    const due = Math.floor(Date.now() / 1000) + 3600;
    let request;
    global.fetch = async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ messageId: "msg-regression" }));
    };
    const args = { url: "https://www.parentingguide.in/api/qstash/", body: { type: "morning", leadId: "test-lead" }, notBeforeEpochSeconds: due };
    await publishScheduled(args);
    assert.equal(request.url, `https://qstash-eu-central-1.upstash.io/v2/publish/${args.url}`);
    assert.equal(request.options.headers["Upstash-Not-Before"], String(due));
    assert.equal(request.options.headers.Authorization, `Bearer ${process.env.QSTASH_TOKEN}`);
    assert.equal(JSON.parse(request.options.body).leadId, "test-lead");
    global.fetch = async () => new Response(`Invalid token ${process.env.QSTASH_TOKEN}`, { status: 401 });
    await assert.rejects(() => publishScheduled(args), error => error.code === "QSTASH_AUTH_FAILED" && error.status === 401 && !error.message.includes(process.env.QSTASH_TOKEN));
    assert.match(JSON.stringify(state.logs), /QSTASH_AUTH_FAILED/);
    assert.equal(JSON.stringify(state.logs).includes(process.env.QSTASH_TOKEN), false);
    global.fetch = async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }); };
    await assert.rejects(() => publishScheduled(args), /fetch failed/);
    assert.match(JSON.stringify(state.logs), /ENOTFOUND/);
  } finally { state.restore(); }
});

test("read-only preflight checks live key matching without publishing or displaying keys", async () => {
  const state = isolate();
  const oldExitCode = process.exitCode;
  try {
    Object.assign(process.env, { QSTASH_BASE_URL: "https://qstash-eu-central-1.upstash.io", QSTASH_TOKEN: "test-secret-token", QSTASH_CURRENT_SIGNING_KEY: "test-current-secret", QSTASH_NEXT_SIGNING_KEY: "test-next-secret", QSTASH_TARGET_URL: "https://www.parentingguide.in" });
    const { main } = require("./scripts/check-qstash.cjs");
    let calls = 0;
    global.fetch = async (url, options) => {
      calls++;
      assert.equal(url, "https://qstash-eu-central-1.upstash.io/v2/keys");
      assert.equal(options.method || "GET", "GET");
      return new Response(JSON.stringify({ current: process.env.QSTASH_CURRENT_SIGNING_KEY, next: "different-key" }));
    };
    await main();
    assert.equal(calls, 1);
    assert.equal(process.exitCode, 1);
    const output = JSON.stringify(state.logs);
    assert.match(output, /Current signing key matches: YES/);
    assert.match(output, /Next signing key matches: NO/);
    for (const name of ["QSTASH_TOKEN", "QSTASH_CURRENT_SIGNING_KEY", "QSTASH_NEXT_SIGNING_KEY"]) assert.equal(output.includes(process.env[name]), false);
  } finally { state.restore(); process.exitCode = oldExitCode; }
});

test("reminder deduplication IDs satisfy QStash's format and remain stable across retries", async () => {
  const state = isolate();
  try {
    process.env.QSTASH_TOKEN = "test-dedup-token";
    const { publishScheduled } = await qstashModule;
    const ids = [];
    global.fetch = async (_url, options) => {
      const id = options.headers["Upstash-Deduplication-Id"];
      if (id.includes(":")) return new Response(JSON.stringify({ error: "DeduplicationId cannot contain ':'" }), { status: 400 });
      assert.match(id, /^[a-f0-9]{64}$/);
      ids.push(id);
      return new Response(JSON.stringify({ messageId: "msg-valid-dedup" }));
    };
    const due = Math.floor(Date.now() / 1000) + 3600;
    const args = { url: "https://www.parentingguide.in/api/qstash/", body: { leadId: "test-lead" }, notBeforeEpochSeconds: due };
    for (const type of ["1day", "morning", "10min", "live"]) {
      await publishScheduled({ ...args, body: { ...args.body, type } });
      await publishScheduled({ ...args, body: { ...args.body, type } });
    }
    assert.equal(new Set(ids).size, 4);
    for (let i = 0; i < ids.length; i += 2) assert.equal(ids[i], ids[i + 1]);
    await publishScheduled({ ...args, body: { leadId: "another-lead", type: "live" } });
    await publishScheduled({ ...args, body: { ...args.body, type: "live" }, notBeforeEpochSeconds: due + 1 });
    assert.equal(new Set(ids).size, 6);
  } finally { state.restore(); }
});
