# Build log

Dated record of real work on Gatekeeper. Entries state what was built and how it was
verified. No vanity metrics: user counts appear here only when they are real and
sourced (repo stars/issues, quoted feedback, T3N credit consumption across DIDs).

## 2026-12-20 — Gatekeeper build day

- Re-checked the official grant page (DoraHacks, Terminal 3 Build+Scale Agent Micro
  Grant): Top 2 builders share a US$1,800 cash micro-grant pool; judging is
  Traction 80% (credits consumed across unique DIDs + submitted dashboard/analytics
  proof) and Visibility 20% (X/TG participation, social impressions/engagement,
  tag @terminal3io). Existing builds allowed. AI-assisted code allowed; shell
  products are explicitly not what they want. Window ends 2026-12-24T15:59Z.
- Confirmed against Terminal 3 official docs what ADK-TS is: the TypeScript SDK of
  the Agent Developer Kit, `@terminal3/t3n-sdk`. Member delegation is the current
  authorization surface; the old agent-auth API was removed in SDK 5.22.0.
  Key claim is self-serve: work-email sign-in on the claim page issues a developer
  key + test credits instantly (key shown once).
- Verified SDK surface against the installed 5.49.0 type definitions rather than
  memory: `updateMemberDelegation` (read-merge-write, union semantics),
  `getMemberDelegation`, `removeMemberDelegationGrants`, `fanOutGrant`,
  `readOnlyScopes`, stateless `invoke()` (`contract_id` / `contract_version` /
  `function_name` / `pii_did`), `createOrganisation` / `createAgent` / `fundAgent`.
- Built the approval inbox (web UI + zero-dependency Node server): three seeded
  requests including one deliberately over-broad request that the UI flags
  (wildcard host, wildcard scope, 30-day window) before any decision.
- Built the adapter boundary: `LiveAdapter` performs real T3N testnet calls;
  `MockAdapter` enforces identical rules locally (`function_not_delegated`,
  `host/http.egress_denied`, expiry) so the demo cannot show a flow the network
  would refuse. Mode is labelled in the UI.
- Tests: expanded 4 → 10, all passing (`npm test`). Coverage: grant fan-out shape,
  double-approve/unknown/duplicate refusal, reject terminality, revoke row set,
  window expiry, pre-approval refusal, in-scope success, egress refusal,
  cross-agent isolation, offline address derivation.
- Wrote `scripts/live-demo.mjs`: the full live sequence (authenticate → org →
  agent → fund 5 credits → approve → grant write/read-back → agent invoke →
  revoke/read-back). **Blocked on one human step:** claiming the developer key
  requires work-email sign-in on the Terminal 3 claim page; that is the account
  holder's step, after which `T3N_API_KEY=... npm run live` runs end to end.
  Until then, no live-network claim is made anywhere in this repo.
- Demo video recorded from the real running UI (scripted interaction, real
  refusals and approvals), frames visually inspected before publishing.
- Repo published publicly; outreach drafts prepared for developer communities.
  Posting and any resulting feedback will be logged here with sources as they
  actually happen — nothing is pre-counted.

## Next

- [x] Live walkthrough completed 2026-12-20 (Actions run 50635701804):
      authenticated DID did:t3n:4a38b5c0…, org did:t3n:e5df5781…, agent
      created+funded, grant write/read-back, invoke attempt (404, contract
      not deployed), revoke/read-back. SDK fixes along the way: Node 24,
      wasmComponent pass-through, canonical z:<org-tid>:vault contract id,
      revoke target wire shape.
- [x] Submitted on DoraHacks 2026-12-21: https://dorahacks.io/build/55698
      ("Build Submitted!", under review, editable before judging). Owner
      decided against build-in-public posts; submission only.

- [x] Live vault proof 2026-12-21 (run 50675772962, LIVE_VAULT_OK):
      contract z:4a38b5c0…:vault id 1332 v0.1.0, store, 403 before grant,
      check-only grant, invoke yes/no all true, store 403, revoke,
      403 after revoke, balance 19171.95 → 17114.89 (2057.06 consumed).
- [x] Live vault proof repeated 2026-12-22 (Actions run 51057417626,
      LIVE_VAULT_OK): new agent DID did:t3n:f1f5b8a6…, contract
      z:4a38b5c0…:vault id 1366 v0.1.1, 403 before grant, check-only grant
      read back, invoke yes/no all true, store 403, revoke, 403 after
      revoke, balance 17094.81 → 15167.78 (1927.03 consumed). Cumulative
      across both vault runs: 3984.09 test credits, 2 agent DIDs + owner +
      organisation DIDs. README now carries the traction-evidence table and
      inbox screenshot (judges land on the repo first).
