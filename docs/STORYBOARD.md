# Demo video storyboard (recorded from the real running UI)

Format: screen recording of the actual Gatekeeper inbox (scripted clicks via
Playwright against the local server), captions burned in. No slides, no mockups:
every refusal and approval on screen is the server's real response. ~90 seconds.

| # | Scene (real UI action) | Caption |
|---|---|---|
| 1 | Inbox loads: 3 pending requests, mode badge visible | "Agents ask first. Nothing is granted by default." |
| 2 | Click "Try agent call before approval" on Inbox Triage → refusal banner | "Before approval, the call is refused: function_not_delegated." |
| 3 | Scroll to Analytics request, risk box visible; click Reject | "Wildcard host, wildcard scope, 30 days — flagged, then rejected." |
| 4 | Approve Inbox Triage (1 hour) → grant row banner + policy table appears | "Approval writes a delegation grant: one function, one host, one hour." |
| 5 | "Run agent call inside scope" → success | "Inside the approved scope, the agent works." |
| 6 | "Try unapproved host" → egress refusal | "Outside it, egress is denied — by the grant, not by a prompt." |
| 7 | Revoke → policy empties; "Try agent call now" → refusal | "Revoke, and the door closes immediately." |
| 8 | Audit trail scroll | "Every decision is on the record. Gatekeeper, on Terminal 3." |

Verification: frames extracted with ffmpeg and visually inspected (text legible,
no blank frames, refusals/approvals readable) before publishing.
