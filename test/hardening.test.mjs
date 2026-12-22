import { test } from "node:test";
import assert from "node:assert";
import { ApprovalGate, canonicalHost } from "../src/gate.mjs";
import { MockAdapter } from "../src/t3-adapter.mjs";

// Adversarial suite: each test is an attack that succeeded against v1.
const base = { agentDid: "did:t3n:agent1", contractId: "z:demo:vault",
  functions: ["check"], hosts: ["api.example.com"], scopes: ["profile/email"],
  ttlSecs: 3600, reason: "verify" };
const invoke = (a, over = {}) => a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId,
  function: "check", host: "api.example.com", nowSecs: 1_700_000_100, ...over });

test("attack: overlapping approval refused; revoke never kills a neighbour", async () => {
  const g = new ApprovalGate(), a = new MockAdapter();
  g.propose({ id: "A", ...base }); g.propose({ id: "B", ...base, ttlSecs: 7200 });
  await a.applyGrants(g.approve("A", 1_700_000_000), "A");
  assert.throws(() => g.approve("B", 1_700_000_000), /already holds a live grant/);
  await a.removeGrants(g.revoke("A").remove, "A");
  await a.applyGrants(g.approve("B", 1_700_000_000), "B"); // slot freed deterministically
  assert.equal((await invoke(a)).ok, true);
});

test("attack: adapter reference-counting — removing owner A keeps owner B", async () => {
  const a = new MockAdapter();
  const row = { grantee: base.agentDid, contract_id: base.contractId, function: "check",
    scopes: [], allowed_hosts: ["api.example.com"],
    window: { valid_from_secs: 1_700_000_000, valid_until_secs: 1_700_003_600 } };
  await a.applyGrants([row], "A"); await a.applyGrants([row], "B");
  await a.removeGrants([{ grantee: row.grantee, contract_id: row.contract_id, function: "check" }], "A");
  assert.equal((await invoke(a)).ok, true);
});

test("attack: wildcard function/host/scope and 10-year TTL can be filed, never approved", () => {
  const g = new ApprovalGate();
  g.propose({ id: "W", ...base, functions: ["*"], hosts: ["*"], scopes: ["profile/*"], ttlSecs: 10 * 365 * 86400 });
  assert.deepEqual(g.list()[0].risks.sort(),
    ["ttl-over-ceiling:315360000>604800", "wildcard-function", "wildcard-host", "wildcard-scope"].sort());
  assert.throws(() => g.approve("W"), /policy ceiling/);
  assert.equal(g.list()[0].status, "pending"); // still rejectable, never granted
  g.reject("W", "too broad");
});

test("attack: scope traversal / encoding tricks refused at proposal", () => {
  const g = new ApprovalGate();
  for (const scope of ["profile/../admin", "profile//email", "profile/%2e%2e/admin", "profile\\admin", "./profile", "profile/./email"])
    assert.throws(() => g.propose({ id: `s-${scope}`, ...base, scopes: [scope] }), /invalid scope/);
});

test("attack: host smuggling — scheme/port/path refused, case+trailing-dot canonical", async () => {
  const g = new ApprovalGate(), a = new MockAdapter();
  for (const host of ["https://api.example.com", "api.example.com:443", "api.example.com/path", "api.example.com@evil.com", "-bad-.example.com"])
    assert.throws(() => g.propose({ id: `h-${host}`, ...base, hosts: [host] }), /invalid host/);
  assert.equal(canonicalHost("API.Example.COM."), "api.example.com");
  g.propose({ id: "H", ...base, hosts: ["API.EXAMPLE.COM."] });
  await a.applyGrants(g.approve("H", 1_700_000_000), "H");
  assert.equal((await invoke(a, { host: "api.example.com." })).ok, true); // same DNS host
  await assert.rejects(invoke(a, { host: "sub.api.example.com" }), (e) => e.code === "host/http.egress_denied");
  await assert.rejects(invoke(a, { host: "api.example.com.evil.com" }), (e) => e.code === "host/http.egress_denied");
});

test("boundary: expiry instant itself is expired in gate and adapter alike", async () => {
  const g = new ApprovalGate(), a = new MockAdapter();
  g.propose({ id: "E", ...base });
  await a.applyGrants(g.approve("E", 1_700_000_000), "E");
  assert.equal((await invoke(a, { nowSecs: 1_700_003_599 })).ok, true);
  await assert.rejects(invoke(a, { nowSecs: 1_700_003_600 }), (e) => e.code === "member_delegation_expired");
  assert.deepEqual(g.sweepExpired(1_700_003_600), ["E"]);
});

test("determinism: same op sequence replays to identical audit + policy", async () => {
  async function run() {
    let t = 1_700_000_000_000;
    const g = new ApprovalGate({ now: () => t }), a = new MockAdapter();
    g.propose({ id: "A", ...base }); g.propose({ id: "B", ...base, functions: ["status"] });
    await a.applyGrants(g.approve("A", 1_700_000_000), "A");
    g.reject("B", "no"); t += 1000;
    await a.removeGrants(g.revoke("A").remove, "A");
    return JSON.stringify({ audit: g.audit, policy: await a.getPolicy(), counts: g.counts() });
  }
  assert.equal(await run(), await run());
});

test("audit chain detects tampering", () => {
  const g = new ApprovalGate();
  g.propose({ id: "A", ...base }); g.approve("A", 1_700_000_000);
  assert.equal(g.verifyAuditChain(), true);
  g.audit[1].event = "rejected";
  assert.equal(g.verifyAuditChain(), false);
});

// Seeded fuzz vs a reference model: invoke succeeds iff the model holds a
// live (approved, unrevoked, unexpired) grant covering function+host.
test("fuzz: 4000 random ops match the reference model exactly", async () => {
  let seed = 0xBADC0DE;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  let nowSecs = 1_700_000_000;
  const g = new ApprovalGate({ now: () => nowSecs * 1000 }), a = new MockAdapter();
  const model = new Map(); // id -> {fn, host, until, live}
  let seq = 0, invokes = 0;
  for (let step = 0; step < 4000; step++) {
    const op = rnd();
    if (op < 0.35 || model.size === 0) {
      const id = `q${seq++}`, fn = pick(["check", "status", "export"]), host = pick(["api.example.com", "kyc.example.com"]);
      const ttl = pick([60, 3600, 86400]);
      g.propose({ id, ...base, functions: [fn], hosts: [host], ttlSecs: ttl });
      model.set(id, { fn, host, ttl, until: null, live: false, pending: true });
    } else if (op < 0.6) {
      const pending = [...model].filter(([, m]) => m.pending);
      if (!pending.length) continue;
      const [id, m] = pick(pending);
      try {
        await a.applyGrants(g.approve(id, nowSecs), id);
        m.pending = false; m.live = true; m.until = nowSecs + m.ttl;
      } catch (e) { assert.match(e.message, /already holds a live grant/); }
    } else if (op < 0.75) {
      const live = [...model].filter(([, m]) => m.live && nowSecs < m.until);
      if (!live.length) continue;
      const [id, m] = pick(live);
      await a.removeGrants(g.revoke(id).remove, id);
      m.live = false;
    } else if (op < 0.85) {
      nowSecs += pick([30, 600, 7200]);
      g.sweepExpired(nowSecs);
    } else {
      const fn = pick(["check", "status", "export", "admin"]);
      const host = pick(["api.example.com", "kyc.example.com", "evil.example.net"]);
      const expected = [...model.values()].some((m) => m.live && m.fn === fn && m.host === host && nowSecs < m.until);
      let ok = true;
      try { await invoke(a, { function: fn, host, nowSecs }); } catch { ok = false; }
      assert.equal(ok, expected, `step ${step}: fn=${fn} host=${host} now=${nowSecs}`);
      invokes++;
    }
  }
  assert.ok(invokes > 300, `only ${invokes} invokes exercised`);
  assert.equal(g.verifyAuditChain(), true);
});
