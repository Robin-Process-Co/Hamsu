---
name: hamsu-security
description: Hamsu - Dependency, runtime, container or CI security review
---

Task context: $ARGUMENTS

Follow root agent.md. Consult current Docs/documentation-governance.md and relevant sections of: Docs/security-exceptions.md, Docs/architecture.md, Docs/operations-runbooks.md. Follow ownership references.

Apply agent.md section 9 and D-132. Review version pins, provenance, scans, exemptions and evidence for the exact revision. Distinguish missing evidence from passed checks.

This skill grants no execution or Git permissions. Default to analysis unless explicitly tasked otherwise. Report evidence, blockers and next action in chat.
