// Gatekeeper: a human approval inbox whose approvals materialize as
// Terminal 3 member-delegation grants (scoped, time-boxed, revocable).
//
// Hardening (2026-12-23, adversarial review of v1). The naive inbox fails
// deterministically, each case reproduced before fixing:
//  1. Revoke-kills-neighbour — two approved requests for the same
//     (agent, contract, function) shared one delegation row, so revoking
//     one silently killed the other while it still showed "approved".
//     Fix: exactly one live approval per (agent, contract, function);
//     overlapping approvals are refused until the first is revoked/expired,
//     and the mock adapter reference-counts rows as defence in depth.
//  2. Wildcard/ceiling bypass — `*` function, `*` host, `profile/../admin`
//     scope and a 10-year TTL were all approvable. Fix: policy ceilings at
//     approval time (max TTL, wildcards refused unless explicitly enabled),
//     structural scope validation (no traversal/encoding tricks) at
//     proposal time. Broad requests can still be *filed* and shown with
//     their risk — they just can never be approved into a grant.
//  3. Host canonicalization — DNS names are case-insensitive and a trailing
//     dot is the same host; exact-string matching made mock and network
//     disagree. Fix: canonicalize (lowercase, strip trailing dot) on both
//     grant and invoke; subdomains and ports remain distinct/denied.
//  4. Audit rewriting — hash-chained audit entries, verifyAuditChain().
//
// Prior work: the propose -> approve/reject -> execute -> audit inbox state
// machine is reused from our DecisionDeck approval-inbox work. Everything
// Terminal 3-specific here is new: approval = fanOutGrant rows written via
// updateMemberDelegation, revocation = removing those rows, and the agent
// calling through invoke() only inside the approved window/hosts/functions.
import { createHash } from "node:crypto";
import { fanOutGrant, readOnlyScopes } from "@terminal3/t3n-sdk";

const STATUSES = ["pending", "approved", "rejected", "revoked", "expired"];
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

export const DEFAULT_POLICY = {
  maxTtlSecs: 7 * 24 * 3600, // one week ceiling; longer needs a fresh approval
  allowWildcards: false,
};

export function canonicalHost(host) {
  if (typeof host !== "string") throw new Error(`host must be a string: ${host}`);
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (h.includes("*")) return h; // wildcard: kept visible, refused at approval
  if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h))
    throw new Error(`invalid host (bare DNS name only, no scheme/port/path): ${host}`);
  return h;
}

function validateScope(scope) {
  if (typeof scope !== "string" || !scope) throw new Error(`invalid scope: ${scope}`);
  if (/[%\\]/.test(scope) || /[\x00-\x1f\x7f]/.test(scope))
    throw new Error(`invalid scope (encoding/control characters refused): ${scope}`);
  for (const seg of scope.split("/")) {
    if (!seg || seg === "." || seg === "..")
      throw new Error(`invalid scope (empty or traversal segment): ${scope}`);
    if (seg !== "*" && !/^[A-Za-z0-9._-]+$/.test(seg))
      throw new Error(`invalid scope segment: ${scope}`);
  }
  return scope;
}

const dedupe = (xs) => [...new Set(xs)];

export class ApprovalGate {
  constructor({ now = () => Date.now(), policy = {} } = {}) {
    this.requests = new Map();
    this.audit = [];
    this.now = now;
    this.policy = { ...DEFAULT_POLICY, ...policy };
  }

  propose({ id, agentDid, agentName, contractId, functions, hosts = [], scopes = [], ttlSecs, reason }) {
    if (!id || !agentDid || !contractId) throw new Error("id, agentDid and contractId are required");
    if (!Array.isArray(functions) || functions.length === 0) throw new Error("at least one function is required");
    for (const fn of functions)
      if (fn !== "*" && !/^[A-Za-z0-9_-]+$/.test(fn ?? "")) throw new Error(`invalid function name: ${fn}`);
    if (!Number.isFinite(ttlSecs) || ttlSecs <= 0) throw new Error("ttlSecs must be a positive number");
    if (this.requests.has(id)) throw new Error(`duplicate request ${id}`);
    const req = {
      id, agentDid, agentName: agentName ?? agentDid, contractId,
      functions: dedupe(functions),
      hosts: dedupe(hosts.map(canonicalHost)),
      scopes: dedupe(scopes.map(validateScope)),
      ttlSecs, reason: reason ?? "", status: "pending",
      createdAt: this.now(), decidedAt: null, grantRows: null, rejectReason: null,
    };
    req.risks = this.#risks(req);
    this.requests.set(id, req);
    this.#log(id, "proposed", { risks: req.risks });
    return req;
  }

  #risks(req) {
    const risks = [];
    if (req.functions.includes("*")) risks.push("wildcard-function");
    if (req.hosts.some((h) => h.includes("*"))) risks.push("wildcard-host");
    if (req.scopes.some((s) => s.split("/").includes("*"))) risks.push("wildcard-scope");
    if (req.ttlSecs > this.policy.maxTtlSecs) risks.push(`ttl-over-ceiling:${req.ttlSecs}>${this.policy.maxTtlSecs}`);
    return risks;
  }

  // Approval materializes as delegation grant rows: one row per function,
  // each carrying the host allowlist and the validity window (snake_case
  // wire shape, exactly as member-delegation-update expects).
  // Policy ceilings and the one-live-grant rule are enforced here, at the
  // last moment before a grant exists — not just flagged in the UI.
  approve(id, nowSecs = Math.floor(this.now() / 1000)) {
    const req = this.#pending(id);
    const risks = this.#risks(req);
    const blocking = risks.filter((r) => this.policy.allowWildcards ? r.startsWith("ttl-") : true);
    if (blocking.length)
      throw new Error(`approval refused by policy ceiling: ${blocking.join(", ")}`);
    this.sweepExpired(nowSecs);
    for (const other of this.requests.values()) {
      if (other.id === id || other.status !== "approved") continue;
      if (other.agentDid === req.agentDid && other.contractId === req.contractId &&
          other.functions.some((f) => req.functions.includes(f)))
        throw new Error(`approval refused: ${other.id} already holds a live grant for ${req.agentDid}/${req.contractId} — revoke or let it expire first (one live grant per agent/contract/function)`);
    }
    const grants = fanOutGrant({
      grantee: req.agentDid,
      contract_id: req.contractId,
      scopes: readOnlyScopes(req.scopes),
      allowed_hosts: req.hosts,
      window: { valid_from_secs: nowSecs, valid_until_secs: nowSecs + req.ttlSecs },
    }, req.functions);
    req.status = "approved";
    req.decidedAt = this.now();
    req.grantRows = grants;
    req.expiresAtSecs = nowSecs + req.ttlSecs;
    this.#log(id, "approved", { grantRows: grants.length, expiresAtSecs: req.expiresAtSecs });
    return grants;
  }

  reject(id, why = "") {
    const req = this.#pending(id);
    req.status = "rejected";
    req.decidedAt = this.now();
    req.rejectReason = why;
    this.#log(id, "rejected", { why });
    return req;
  }

  // Revocation intent: drop every grant row for this grantee/contract.
  // The live adapter performs the read-merge-write against T3N; the mock
  // adapter applies the same merge locally so behaviour is identical.
  // Because approvals never overlap, this can only remove this request's
  // own rows — never a neighbour's.
  revoke(id) {
    const req = this.#get(id);
    if (req.status !== "approved") throw new Error(`${id} is ${req.status}, only approved requests can be revoked`);
    req.status = "revoked";
    req.decidedAt = this.now();
    this.#log(id, "revoked");
    return {
      grantee: req.agentDid,
      remove: (req.grantRows ?? []).map((g) => ({
        grantee: g.grantee, contract_id: g.contract_id, function: g.function,
      })),
      grants: [],
    };
  }

  // Lazily expire approved requests whose window has closed. The boundary
  // instant is already expired (>=), matching the adapter's invoke check.
  sweepExpired(nowSecs = Math.floor(this.now() / 1000)) {
    const expired = [];
    for (const req of this.requests.values()) {
      if (req.status === "approved" && req.expiresAtSecs !== undefined && nowSecs >= req.expiresAtSecs) {
        req.status = "expired";
        this.#log(req.id, "expired");
        expired.push(req.id);
      }
    }
    return expired;
  }

  list(status) {
    this.sweepExpired();
    const all = [...this.requests.values()].sort((a, b) => b.createdAt - a.createdAt);
    return status ? all.filter((r) => r.status === status) : all;
  }

  counts() {
    this.sweepExpired();
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of this.requests.values()) c[r.status] += 1;
    return c;
  }

  verifyAuditChain() {
    let prev = "genesis";
    for (const e of this.audit) {
      const { hash, ...rest } = e;
      if (e.prev !== prev || sha256(JSON.stringify(rest)) !== hash) return false;
      prev = hash;
    }
    return true;
  }

  #get(id) {
    const req = this.requests.get(id);
    if (!req) throw new Error(`unknown ${id}`);
    return req;
  }

  #pending(id) {
    const req = this.#get(id);
    if (req.status !== "pending") throw new Error(`${id} is ${req.status}, not pending`);
    return req;
  }

  #log(id, event, extra = {}) {
    const prev = this.audit.length ? this.audit[this.audit.length - 1].hash : "genesis";
    const entry = { id, event, at: this.now(), ...extra, prev };
    entry.hash = sha256(JSON.stringify(entry));
    this.audit.push(entry);
  }
}
