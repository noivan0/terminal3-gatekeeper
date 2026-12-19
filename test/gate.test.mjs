import { test } from "node:test";
import assert from "node:assert";
import { ApprovalGate } from "../src/gate.mjs";
import { MockAdapter, DelegationDenied } from "../src/t3-adapter.mjs";
import { eth_get_address } from "@terminal3/t3n-sdk";

const base = { id: "r1", agentDid: "did:t3n:agent1", contractId: "z:demo:vault",
  functions: ["check", "read"], hosts: ["api.example.com"], scopes: ["profile/email"],
  ttlSecs: 3600, reason: "verify member email" };

test("approve fans out one grant row per function, time-boxed", () => {
  const g = new ApprovalGate(); g.propose(base);
  const grants = g.approve("r1", 1_700_000_000);
  assert.equal(grants.length, 2);
  for (const gr of grants) {
    assert.equal(gr.grantee, "did:t3n:agent1");
    assert.deepEqual(gr.allowed_hosts, ["api.example.com"]);
    assert.equal(gr.window.valid_until_secs - gr.window.valid_from_secs, 3600);
    assert.deepEqual(gr.scopes, [{ path: "profile/email", access: ["read"] }]);
  }
  assert.deepEqual(grants.map((x) => x.function).sort(), ["check", "read"]);
});

test("double-approve, unknown id, and bad input are refused", () => {
  const g = new ApprovalGate(); g.propose(base); g.approve("r1");
  assert.throws(() => g.approve("r1"), /not pending/);
  assert.throws(() => g.reject("nope"), /unknown/);
  assert.throws(() => g.propose(base), /duplicate/);
  assert.throws(() => g.propose({ ...base, id: "r2", functions: [] }), /at least one function/);
  assert.throws(() => g.propose({ ...base, id: "r3", ttlSecs: 0 }), /positive/);
});

test("reject writes no grant and is terminal", () => {
  const g = new ApprovalGate(); g.propose(base);
  g.reject("r1", "scope too broad");
  assert.equal(g.list()[0].status, "rejected");
  assert.throws(() => g.approve("r1"), /not pending/);
  assert.throws(() => g.revoke("r1"), /only approved/);
});

test("revoke emits exactly the approved rows for removal", () => {
  const g = new ApprovalGate(); g.propose(base); g.approve("r1", 1_700_000_000);
  const intent = g.revoke("r1");
  assert.deepEqual(intent.grants, []);
  assert.deepEqual(intent.remove.map((r) => r.function).sort(), ["check", "read"]);
  assert.equal(g.audit.map((a) => a.event).join(","), "proposed,approved,revoked");
});

test("approved requests expire when the window closes", () => {
  let now = 1_700_000_000_000;
  const g = new ApprovalGate({ now: () => now }); g.propose(base); g.approve("r1");
  now += 3601_000;
  assert.deepEqual(g.sweepExpired(), ["r1"]);
  assert.equal(g.counts().expired, 1);
});

test("mock policy: call before approval is function_not_delegated", async () => {
  const a = new MockAdapter();
  await assert.rejects(
    a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "check", host: "api.example.com" }),
    (e) => e instanceof DelegationDenied && e.code === "function_not_delegated");
});

test("mock policy: approved call succeeds, unapproved host is egress_denied", async () => {
  const g = new ApprovalGate(); const a = new MockAdapter();
  g.propose(base); await a.applyGrants(g.approve("r1"));
  const ok = await a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "check", host: "api.example.com" });
  assert.equal(ok.ok, true);
  await assert.rejects(
    a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "check", host: "evil.example.net" }),
    (e) => e.code === "host/http.egress_denied");
  await assert.rejects(
    a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "export", host: "api.example.com" }),
    (e) => e.code === "function_not_delegated");
});

test("mock policy: revocation and expiry both close the door", async () => {
  const g = new ApprovalGate(); const a = new MockAdapter();
  g.propose(base); await a.applyGrants(g.approve("r1", 1_700_000_000));
  await assert.rejects(
    a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "check", host: "api.example.com", nowSecs: 1_700_003_601 }),
    (e) => e.code === "member_delegation_expired");
  await a.removeGrants(g.revoke("r1").remove);
  assert.equal((await a.getPolicy()).length, 0);
  await assert.rejects(
    a.agentInvoke({ agentDid: base.agentDid, contractId: base.contractId, function: "check", host: "api.example.com", nowSecs: 1_700_000_100 }),
    (e) => e.code === "function_not_delegated");
});

test("one agent's grant never authorizes another agent", async () => {
  const g = new ApprovalGate(); const a = new MockAdapter();
  g.propose(base); await a.applyGrants(g.approve("r1"));
  await assert.rejects(
    a.agentInvoke({ agentDid: "did:t3n:other", contractId: base.contractId, function: "check", host: "api.example.com" }),
    (e) => e.code === "function_not_delegated");
});

test("SDK eth_get_address derives a checksummed address offline", () => {
  assert.match(eth_get_address("0x" + "11".repeat(32)), /^0x[0-9a-fA-F]{40}$/);
});
