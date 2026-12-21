---
name: hamsu-review
description: Hamsu - Read-only change review and handoff
---

Task context: $ARGUMENTS

Follow root agent.md. Consult current Docs/documentation-governance.md and relevant sections of: Docs/documentation-governance.md, Docs/operations-runbooks.md. Follow ownership references.

Compare scope and sanitized diff to owner docs. Prioritize defects by severity with path and line. Separate observed test evidence from plans. End with agent.md sections 11.5 and 11.6 status including unknowns, the branch disposition and the local/remote branch counts (agent.md §11.8). Do not synchronize or mutate anything.

This skill grants no execution or Git permissions. Default to analysis unless explicitly tasked otherwise. Report evidence, blockers and next action in chat.
