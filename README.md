# Gatekeeper — approve what your agents may do, nothing more

AI agents keep asking for standing access: your inbox, your identity documents, your
customer data. Gatekeeper turns that around. An agent files a request — one contract,
named functions, named hosts, read-only data scopes, and a time window. You approve,
reject, or revoke from one inbox. Approval is not a UI state: it is written to
Terminal 3 as a **member-delegation grant**, so the network itself refuses anything
outside the scope you approved.

> An agent with no grant is refused before the contract runs
> (`function_not_delegated`). An agent whose grant lacks a host runs the contract but
> its outbound call fails (`host/http.egress_denied`). Revocation removes the grant
> rows; expiry closes the window. That enforcement is Terminal 3's — Gatekeeper is
> the human decision layer on top of it.

## The scenario

1. **Inbox Triage Agent** asks: `check` on the vault contract, may call
   `api.mail.example.com`, read scope `profile/email`, for 1 hour — to verify a
   member's email matches before sending a summary. The address itself never leaves
   the enclave; the agent gets a yes/no.
2. Before you approve, the agent's call is refused. Try it in the demo:
   *"Try agent call before approval."*
3. You approve. Gatekeeper fans the approval out into grant rows (one per function,
   via the SDK's `fanOutGrant`) and writes them with `updateMemberDelegation`.
4. The agent calls through stateless `invoke()` with its own API key — inside scope
   it succeeds; to an unapproved host it is refused.
5. **Analytics Agent** asks for `export`, wildcard host, wildcard scope, 30 days.
   Gatekeeper flags all three risks before you decide. Reject it.
6. Revoke the first grant. The agent's next call is refused again. Every step is in
   the audit trail.

## Live on T3N testnet — traction evidence

Gatekeeper is not a mockup: the full approval flow runs against Terminal 3
testnet, repeatably, from GitHub Actions. Each run creates a **new agent DID**,
funds it, is refused before approval (403), receives a Gatekeeper approval for
exactly one function (`check`, no hosts, no scopes, 1-hour window), gets
yes/no answers only from `invoke()`, is refused the ungranted `store` function
(403), then has the grant revoked and is refused again (403).

| Run (UTC) | Agent DID | Contract | Credits consumed | Result |
|---|---|---|---|---|
| [2026-12-21](https://github.com/noivan0/terminal3-gatekeeper/actions/runs/50675772962) | `did:t3n:20f1db0d…89fb0` | `z:4a38b5c0…:vault` id 1332 v0.1.0 | 2,057.06 | `LIVE_VAULT_OK` |
| [2026-12-22](https://github.com/noivan0/terminal3-gatekeeper/actions/runs/51057417626) | `did:t3n:f1f5b8a6…64693` | `z:4a38b5c0…:vault` id 1366 v0.1.1 | 1,927.03 | `LIVE_VAULT_OK` |

- **Unique DIDs so far:** owner `did:t3n:4a38b5c0…1103c4`, organisation
  `did:t3n:e5df5781…627d`, plus one new agent DID per live run (two above).
- **Credits consumed across the two vault runs: 3,984.09 test credits**
  (owner balance 19,171.95 → 15,167.78; per-run balances in BUILD_LOG.md).
- **Stated plainly:** this adoption is builder-run live usage proving the
  product end to end on the real network — no external users are claimed.
  The same flow is open to any developer with a self-serve T3N key (below).
- Demo video (63s, real running UI): [docs/media/gatekeeper-demo.mp4](docs/media/gatekeeper-demo.mp4)

![Gatekeeper approval inbox](docs/media/gatekeeper-inbox.png)

## Run it

```bash
npm install
npm start          # http://localhost:4173 — local demo, no key needed
npm test           # 19 tests: 10 unit + 9 adversarial/property (below)
```

Local demo mode enforces the same delegation rules in memory (same refusal codes),
so the flow you see is the flow the network enforces. The UI labels the mode plainly.

### Go live on T3N testnet

1. Claim a developer key + test credits — self-serve, no approval wait, sign in with
   your work email (the key is shown once):
   https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens
2. Run the full live walkthrough (authenticate → organisation → agent → fund →
   approve → grant write + read-back → agent `invoke()` → revoke + read-back):

```bash
T3N_API_KEY=<your key> npm run live
```

3. Or run the inbox itself against testnet:

```bash
T3N_API_KEY=<your key> AGENT_API_KEY=<org agent key> npm start
```

## How it maps to Terminal 3 ADK-TS

ADK is Terminal 3's Agent Developer Kit; ADK-TS is its TypeScript SDK,
[`@terminal3/t3n-sdk`](https://www.npmjs.com/package/@terminal3/t3n-sdk) (5.49.0 here).
Gatekeeper uses only the current member-delegation vocabulary — the old "agent auth"
API was removed from the SDK in 5.22.0.

| Gatekeeper action | ADK-TS call |
|---|---|
| Approve | `fanOutGrant(...)` → `client.updateMemberDelegation(rows)` (SDK read-merge-write) |
| Standing policy view | `client.getMemberDelegation()` |
| Revoke | `client.removeMemberDelegationGrants(rows)` |
| Agent call | `invoke({ apiKey, request: { contract_id, contract_version, function_name, pii_did } })` |
| Identity | `handshake()` → `authenticate(createEthAuthInput(address))`, DID read back from session |
| Agent provisioning | `createOrganisation` → `createAgent` → `fundAgent(agentDid, toBaseUnits(5))` |

Grant rows are the flat snake_case wire shape: `grantee`, `contract_id`, `function`
(one per row), `scopes` (`{path, access}`, read-only via `readOnlyScopes`),
`allowed_hosts`, `window {valid_from_secs, valid_until_secs}`.

## Layout

- `src/gate.mjs` — approval state machine (propose → approve/reject → revoke/expire → audit)
- `src/t3-adapter.mjs` — the Terminal 3 boundary: `LiveAdapter` (real testnet) and
  `MockAdapter` (same rules, in memory) behind one interface
- `src/server.mjs` — zero-dependency inbox server + JSON API
- `public/index.html` — the inbox UI
- `scripts/live-demo.mjs` — end-to-end live testnet walkthrough
- `test/gate.test.mjs` — 10 tests
- `test/hardening.test.mjs` — 9 adversarial tests (below)

## Adversarial hardening — determinism under attack

We attacked our own v1; every row below reproduced before it was fixed:

| Attack (reproduced on v1) | Fix |
|---|---|
| Two approved requests sharing (agent, contract, function): revoking one **silently killed the other** while it still showed "approved" | Exactly one live grant per (agent, contract, function) — overlapping approvals refused until revoke/expiry; adapter rows reference-counted per owner as defence in depth |
| `*` function + `*` host + `profile/../admin` scope + **10-year TTL** all approvable | Policy ceilings at approval: max TTL 7 days, wildcards refused (broad requests can be filed and risk-flagged, never granted); traversal/encoding scopes refused at proposal |
| Host matching was exact-string: `API.EXAMPLE.COM.` ≠ `api.example.com` (mock/network divergence), scheme/port/path forms unvalidated | DNS canonicalization on grant and invoke; bare-hostname validation; subdomains and lookalike suffixes still denied |
| Audit log was a rewritable array | Hash-chained entries, `verifyAuditChain()` |

Proof: seeded fuzz of **4,000 random propose/approve/revoke/expire/invoke
operations** checked against an independent reference model — invoke
succeeds iff a live grant covers function+host+window, zero mismatches —
plus a determinism replay test (same op sequence → byte-identical audit
and policy). `npm test` — 19/19 offline.

## Prior work, stated plainly

The propose → approve/reject → execute → audit inbox state machine is reused from
our earlier DecisionDeck approval-inbox work. Everything Terminal 3-specific is new
for this build: the delegation-grant translation (`fanOutGrant` rows, host allowlist,
validity window), revocation semantics, the live/mock adapter boundary, and the
agent `invoke()` path. Existing builds are explicitly allowed by the grant program;
this README says exactly what was reused so judges don't have to guess.

## Build log & feedback

- [BUILD_LOG.md](BUILD_LOG.md) — dated, factual build record (what was built, what
  was verified, what is still blocked and on whom).
- Feedback wanted, especially from people running agents against sensitive data:
  what would make you trust an approval inbox with real delegation? Open an issue —
  real feedback, quoted with permission, is how this improves.

MIT licensed.
