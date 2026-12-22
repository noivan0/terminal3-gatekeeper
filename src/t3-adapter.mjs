// Terminal 3 adapter boundary.
//
// Two implementations with identical behaviour at the Gatekeeper layer:
//  - MockAdapter: in-memory delegation document. Used for local demo/tests
//    when no T3N_API_KEY is present. It enforces the same rules the node
//    enforces (function_not_delegated, egress allowlist, validity window)
//    so the demo cannot show a flow the real network would refuse.
//  - LiveAdapter: real T3N testnet calls through @terminal3/t3n-sdk
//    (ADK-TS). Requires T3N_API_KEY from the self-serve claim page
//    (https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens).
//    Approval writes grants with updateMemberDelegation (SDK read-merge-write),
//    revocation removes the rows the same way, and the agent calls the
//    contract statelessly through invoke() with its own API key.
import {
  T3nClient, loadWasmComponent, resolveTrustAnchor, setEnvironment,
  eth_get_address, metamask_sign, createEthAuthInput, invoke, NODE_URLS,
} from "@terminal3/t3n-sdk";

export class DelegationDenied extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const keyOf = (g) => `${g.grantee}|${g.contract_id}|${g.function}`;
// DNS canonical form: case-insensitive, trailing dot is the same host.
const canonHost = (h) => String(h).trim().toLowerCase().replace(/\.$/, "");

// Reference-counted rows: several owners may hold rows for the same
// (grantee, contract, function); removing one owner's rows never deletes
// another's. (The gate additionally refuses overlapping live approvals,
// so on the live network — where rows are keyed the same way — revocation
// can never kill a neighbour's grant either.)
export class MockAdapter {
  constructor() { this.mode = "mock"; this.policy = new Map(); this.calls = []; }

  async applyGrants(grants, ownerId = "default") {
    for (const g of grants) {
      const k = keyOf(g);
      if (!this.policy.has(k)) this.policy.set(k, new Map());
      this.policy.get(k).set(ownerId, g);
    }
    return { written: grants.length, policySize: this.#size() };
  }

  async removeGrants(remove, ownerId = null) {
    for (const r of remove) {
      const owners = this.policy.get(keyOf(r));
      if (!owners) continue;
      if (ownerId === null) owners.clear(); else owners.delete(ownerId);
      if (owners.size === 0) this.policy.delete(keyOf(r));
    }
    return { removed: remove.length, policySize: this.#size() };
  }

  #size() { let n = 0; for (const owners of this.policy.values()) n += owners.size; return n; }

  async getPolicy() { return [...this.policy.values()].flatMap((owners) => [...owners.values()]); }

  // Simulates the node's delegated invoke() check, with deterministic
  // error precedence: no grant > expired/not-yet-valid > egress denied.
  // A call succeeds iff some live grant covers function, window and host.
  async agentInvoke({ agentDid, contractId, function: fn, host, nowSecs = Math.floor(Date.now() / 1000) }) {
    const candidates = [
      ...(this.policy.get(`${agentDid}|${contractId}|${fn}`)?.values() ?? []),
      ...(this.policy.get(`${agentDid}|${contractId}|*`)?.values() ?? []),
    ];
    if (candidates.length === 0) {
      throw new DelegationDenied("function_not_delegated",
        `Forbidden (function_not_delegated): ${agentDid} not permitted to act on behalf of the data owner for ${contractId}/${fn}`);
    }
    const inWindow = candidates.filter((g) =>
      (g.window?.valid_from_secs == null || nowSecs >= g.window.valid_from_secs) &&
      (g.window?.valid_until_secs == null || nowSecs < g.window.valid_until_secs));
    if (inWindow.length === 0) {
      const notYet = candidates.some((g) => g.window?.valid_from_secs != null && nowSecs < g.window.valid_from_secs);
      throw new DelegationDenied(notYet ? "member_delegation_not_yet_valid" : "member_delegation_expired",
        notYet ? "grant window has not started" : "grant window has expired");
    }
    if (host && !inWindow.some((g) => (g.allowed_hosts ?? []).map(canonHost).includes(canonHost(host)))) {
      throw new DelegationDenied("host/http.egress_denied", `egress to ${host} is not in allowed_hosts`);
    }
    const result = { ok: true, contract: contractId, function: fn, host: host ?? null, at: nowSecs };
    this.calls.push(result);
    return result;
  }
}

export class LiveAdapter {
  constructor({ apiKey, env = "testnet" } = {}) {
    if (!apiKey) throw new Error("LiveAdapter requires T3N_API_KEY (claim it self-serve, see README)");
    this.mode = "live";
    this.apiKey = apiKey;
    this.env = env;
    this.client = null;
    this.did = null;
  }

  async connect() {
    if (this.client) return this.did;
    setEnvironment(this.env);
    const wasmComponent = await loadWasmComponent();
    const address = eth_get_address(this.apiKey);
    this.client = new T3nClient({
      baseUrl: NODE_URLS[this.env],
      wasmComponent,
      trustAnchor: await resolveTrustAnchor(this.env),
      handlers: { EthSign: metamask_sign(address, undefined, this.apiKey) },
    });
    await this.client.handshake();
    const did = await this.client.authenticate(createEthAuthInput(address));
    this.did = typeof did === "string" ? did : did.value;
    return this.did;
  }

  async applyGrants(grants) {
    await this.connect();
    await this.client.updateMemberDelegation(grants);
    const policy = await this.client.getMemberDelegation();
    return { written: grants.length, policy };
  }

  async removeGrants(remove) {
    await this.connect();
    await this.client.removeMemberDelegationGrants(remove.map(({grantee, contract_id}) => ({grantee, contract_id})));
    const policy = await this.client.getMemberDelegation();
    return { removed: remove.length, policySize: (policy?.grants ?? []).length };
  }

  async getPolicy() {
    await this.connect();
    return this.client.getMemberDelegation();
  }

  // Stateless agent call: the org-owned agent presents its own API key.
  async agentInvoke({ agentApiKey, contractId, contractVersion = "1.0.0", function: fn, input = {}, piiDid }) {
    if (!agentApiKey) throw new Error("agentInvoke requires the agent API key (AGENT_API_KEY)");
    return invoke({
      baseUrl: NODE_URLS[this.env],
      apiKey: agentApiKey,
      request: { contract_id: contractId, contract_version: contractVersion, function_name: fn, input, ...(piiDid ? { pii_did: piiDid } : {}) },
    });
  }
}

export function adapterFromEnv(env = process.env) {
  return env.T3N_API_KEY
    ? new LiveAdapter({ apiKey: env.T3N_API_KEY, env: env.T3N_ENV ?? "testnet" })
    : new MockAdapter();
}
