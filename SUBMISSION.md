# DoraHacks submission packet — Terminal 3 Build+Scale Agent Micro Grant

Deadline on the official page: 2026-12-24T15:59:00Z (2026-12-25 00:59 KST).
Judging: Traction 80% (credits consumed across unique DIDs + submitted
dashboard/analytics proof), Visibility 20% (X/TG participation, social
impressions/engagement, tag @terminal3io). Existing builds allowed.
Fill each field below verbatim; replace bracketed items after the live run.

## Build Name
Gatekeeper

## Tagline
Approve what your agents may do, nothing more — human approval enforced by Terminal 3 delegation grants.

## Category
AI agent governance / privacy-preserving agent infrastructure (pick the closest
category offered in the form; if free tags: agents, delegation, privacy, ADK-TS).

## Vision / Description
AI agents keep asking for standing access to sensitive data. Gatekeeper makes
the human decision the enforcement point.

An agent files a request: one contract, named functions, named hosts, read-only
data scopes, and a time window. A human approves, rejects, or revokes from one
inbox. Approval is not a UI state — it is written to Terminal 3 as a
member-delegation grant (one row per function via `fanOutGrant`, written with
`updateMemberDelegation`), so the network itself refuses anything outside the
approved scope: no grant means `function_not_delegated` before the contract
runs; an unapproved host means `host/http.egress_denied`; revocation removes
the rows (`removeMemberDelegationGrants`); expiry closes the window. The agent
calls statelessly through `invoke()` with its own org-issued API key.

The demo includes a deliberately over-broad request (wildcard host, wildcard
scope, 30-day window) that Gatekeeper flags before the human decides — because
the most important approval is the one you refuse.

Why this matters for Terminal 3: delegation is the platform's core promise —
AI working with sensitive information without exposing it. Gatekeeper is the
missing human layer that makes delegation legible and decidable by the data
owner, in one screen, with an audit trail.

Prior work, stated plainly: the propose → approve/reject → execute → audit
inbox state machine is reused from our earlier DecisionDeck approval-inbox
work. Everything Terminal 3-specific is new: delegation-grant translation,
revocation semantics, live/mock adapter boundary, agent invoke() path.

## GitHub
https://github.com/noivan0/terminal3-gatekeeper

## Demo
- Video (63s, recorded from the real running UI): https://github.com/noivan0/terminal3-gatekeeper/blob/main/docs/media/gatekeeper-demo.mp4
- Run locally: `npm install && npm start` → http://localhost:4173 (local demo
  mode enforces the same delegation rules and is labelled as such in the UI)
- Tests: `npm test` — 10/10 passing
- Live testnet walkthrough: `T3N_API_KEY=<key> npm run live`
  [After the account holder claims the self-serve key and the live run
  completes, replace this line with the real evidence: authenticated DID,
  organisation DID, agent DID, grant read-back, invoke result, credits
  consumed. Do not submit traction numbers that have not happened.]

## Traction evidence (attach what is real at submission time)
- Build log with dated, verifiable entries: BUILD_LOG.md in the repo.
- [Dashboard screenshot: inbox counts + standing policy + audit trail.]
- [T3N credits consumed across unique DIDs, from the live run.]
- [Links to build-in-public posts tagging @terminal3io and the Developer
  Telegram, with platform-reported impressions/engagement.]
- [Real user feedback, quoted with permission.]

## Team
Solo builder (DoraHacks account: noivan / OGAMDO).
