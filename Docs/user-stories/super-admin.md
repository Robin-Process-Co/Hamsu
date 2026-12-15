# Super Admin User Stories

- **Authority:** Maintained Super Admin user-story reference for the isolated Admin Panel plane (Decisions D-054–D-060). Product rules below are recorded under Decision **D-130**.
- **Scope:** Super Admin (`super_admin`) scenarios only. Main-application registration/authentication remains governed by `user-registration-authentication.md` and is out of scope here.
- **Non-duplication:** Permission grants remain owned by `rbac.md`. Admin Panel capability surfaces remain owned by `admin-panel.md`. Deployment and plane isolation remain owned by `architecture.md` §8.5. End-to-end MVP journey indexing continues in `user-journeys.md`, which cites this file for Super Admin stories.
- **Status:** Approved subsections: **Initial Super Admin Bootstrap and Authentication** (Decision **D-130**) and **Server-operated Super Admin recovery** (Decision **D-131**). Other Super Admin workflows remain incomplete and must not be invented in this file or elsewhere.
- **Implementation status:** Admin IdP (`keycloak-admin` / realm `hamsu-admin`), Admin Panel auth/setup APIs, and server recovery script are implemented in-repo for the development stack. Acceptance criteria remain verification targets; treat CI unit checks and deploy probes separately from full browser/IdP acceptance evidence.

Future approved Super Admin scenarios must extend **this same file** rather than being scattered across unrelated documents.

---

## 1. Initial Super Admin Bootstrap and Authentication

### 1.1 Actor

- **Primary actor:** The singleton Super Admin operator on the **separate Admin identity system** (Admin Panel IdP / Admin plane).
- **System:** Admin Panel authentication and setup enforcement on the Admin domain.

Main-application sessions and tokens must not authenticate this actor or grant Admin Panel access (D-054 / D-055 / D-060).

### 1.2 User story

As the singleton Super Admin, I need a controlled first-time bootstrap and authentication journey on the Admin identity system so that I can replace the development bootstrap password, enroll and verify TOTP, and only then use normal Admin Panel capabilities—without creating a second Super Admin or allowing incomplete setup to reach administrative surfaces.

### 1.3 Preconditions

- The Admin Panel is served on its **separate domain** and uses its **separate database** and **separate Admin identity system** (D-054 / D-055 / D-057).
- Initial development bootstrap credentials exist for the current **development** environment only:
  - Username: `hamsuadmin`
  - Password: `hamsuadmin`
- These fixed credentials are **not** an approved production credential policy.
- No second Super Admin account exists; the Admin identity system must enforce a **singleton** Super Admin after initial provisioning (Decision D-130).
- Completing bootstrap does not grant permissions beyond the approved `super_admin` permission model in `rbac.md`, and does not bypass workflow restrictions owned by other documents.

### 1.4 Required journey

Mandatory first-login / setup sequence:

1. The administrator authenticates with the initial development credentials (`hamsuadmin` / `hamsuadmin`) on the Admin identity system.
2. The system requires the administrator to **change the password**.
3. Once the password change succeeds, the **previous password is invalid**.
4. The system requires **TOTP enrollment**.
5. Enrollment is complete **only after** the administrator successfully submits a **valid code** generated from the enrolled TOTP secret.
6. **Normal Admin Panel access** becomes available **only after both** the password change and verified TOTP enrollment are complete.

Subsequent authentication:

- Later sign-ins require the **changed password** and a **valid TOTP code**.
- Completing setup must **not** cause the original bootstrap password to become usable again.
- Redeployment or repeated initialization must **not** reset the password, remove TOTP enrollment, or recreate the initial Super Admin account.
- Repeated bootstrap execution must **not** create a duplicate Super Admin.

Do **not** invent password-complexity rules, TOTP algorithm parameters, recovery codes, or password/TOTP reset procedures that have not been approved.

### 1.5 Access restrictions during setup

- Before setup is complete, permit **only** the authentication and setup operations required for the **current** unfinished step.
- Administrative pages, operational APIs, and business actions remain **unavailable** until both mandatory steps (password change and verified TOTP enrollment) are complete.
- These restrictions must be enforced **server-side**. Frontend routing alone is insufficient.
- Interrupted setup must **preserve completed steps** and require completion of the **remaining** step after appropriate authentication.
- Logging out, reloading a page, calling an API directly, or restarting a service must **not** bypass setup requirements.
- Token formats, endpoint names, and database fields are **not** specified here unless already established elsewhere in the repository; this subsection owns the product journey and enforcement outcomes, not new API or schema invention.

### 1.6 Singleton Super Admin rule

- After initial provisioning, the Admin identity system has **exactly one** Super Admin account.
- Creating a second Super Admin account, or promoting another account to Super Admin, is **prohibited**.
- The singleton rule must be enforced **server-side**, not only through hidden or disabled UI controls.
- Repeated bootstrap execution must not create a duplicate Super Admin.
- Account deletion, replacement, succession, and identity-transfer workflows remain **undecided** and must not be inferred from this subsection. **Server-operated recovery of the existing singleton account** is approved separately in §2 (Decision **D-131**) and is not a second Super Admin, promotion, or delete-and-recreate path.

### 1.7 Network restrictions

- The Admin Panel already has a separate domain (D-054).
- **IP-based access restrictions** are deferred to a future security enhancement.
- They are **not** a prerequisite or acceptance blocker for this subsection.
- Do not describe IP restrictions as currently implemented, and do not reopen that topic as a blocking question for this documented journey.

### 1.8 Acceptance criteria

These criteria document expected behavior for future verification. They do **not** assert that the current codebase already passes them.

| ID | Criterion |
|---|---|
| SA-AC-01 | Initial development credentials (`hamsuadmin` / `hamsuadmin`) start the mandatory setup journey on the Admin identity system. |
| SA-AC-02 | No administrative pages, operational APIs, or business actions are available before the password change succeeds. |
| SA-AC-03 | Completing the password change alone does not unlock normal Admin Panel access. |
| SA-AC-04 | Displaying TOTP enrollment information (for example a secret or QR presentation) alone does not complete enrollment. |
| SA-AC-05 | Submitting an invalid TOTP code does not complete enrollment. |
| SA-AC-06 | Successful TOTP verification after a successful password change completes setup and then permits normal Admin Panel access under the approved `super_admin` model. |
| SA-AC-07 | After a successful password change, the previous bootstrap password fails authentication. |
| SA-AC-08 | Interrupted setup resumes without bypassing unfinished requirements; completed steps remain satisfied and unfinished steps remain required. |
| SA-AC-09 | After setup completion, later sign-ins require the changed password and a valid TOTP code. The Admin backend must validate the submitted password with the separate Admin IdP **before** issuing a TOTP challenge or advancing the UI. An incorrect password must not create a login-challenge cookie or show the TOTP step. Password acceptance issues a short-lived server challenge (HttpOnly cookie); the TOTP step uses that challenge context and must not require resending the password unless a separate documented protocol says otherwise. Submitting an empty or incomplete TOTP code must show a visible Persian validation error and must not leave the TOTP step unchanged. Missing, expired, or consumed challenge errors are distinct from invalid username/password. |
| SA-AC-10 | Attempts to create a second Super Admin account, or to promote another account to Super Admin, are rejected server-side. |
| SA-AC-11 | Repeated initialization / redeployment does not create duplicate Super Admin accounts and does not reset a completed password change or verified TOTP enrollment. |

### 1.9 Explicitly unresolved topics

The following remain **OPEN**. They do not authorize invented workflows, additional Super Admin accounts, or production credential policies:

- Self-service lost-TOTP recovery without server-operator intervention.
- Self-service forgotten-password recovery without server-operator intervention.
- Super Admin account replacement, deletion, succession, or identity-transfer workflows (**narrowed:** access recovery for the **existing** singleton account is approved in §2 / D-131; those broader replacement topics stay OPEN).
- Production bootstrap credentials and any production-specific initial-provisioning policy.
- Password-complexity rules beyond the mandatory change itself.
- TOTP algorithm parameters, issuer labeling, clock-skew policy, and recovery-code issuance (beyond the verified-enrollment requirement already stated).
- IP-based Admin Panel access restrictions (deferred; non-blocking for this subsection).
- Other Super Admin operational workflows (user administration beyond singleton enforcement, day-to-day panel journeys, SMTP Admin UI, incomplete-registration deactivation, and similar) remain incomplete unless separately approved and appended to this file.

---

## 2. Server-operated Super Admin recovery

**Decision:** D-131.

### 2.1 Actor

- **Primary actor:** An authorized **server operator** with privileged host/Compose access to the Admin plane (not a public Admin Panel user journey).
- **Affected account:** The existing singleton Super Admin on the separate Admin identity system.

### 2.2 User story

As an authorized server operator, when the Super Admin password is lost or the previous administrator leaves, I need a server-side recovery procedure that resets access for the **existing** singleton Super Admin account so a successor can complete mandatory password change and new TOTP enrollment—without creating a second Super Admin, promoting another account, or deleting and recreating the account.

### 2.3 Preconditions

- The singleton Super Admin account already exists and can be unambiguously identified.
- The operator runs recovery only through an appropriately privileged **server-side** execution context under existing deployment access controls.
- Recovery is **not** exposed as a public web endpoint or unauthenticated application feature.
- For administrator departure: this procedure resets **application** access only. Revoking the departing person’s server, deployment, and secrets-management access remains an **infrastructure** responsibility; persistent server access could otherwise allow another reset.

### 2.4 Required journey

1. Operator explicitly identifies the target environment and the existing singleton Admin account.
2. Recovery refuses to proceed if the account is missing, ambiguous, or the singleton invariant is violated. It must **not** silently create an account to “repair” those cases.
3. Recovery generates a cryptographically strong **temporary password**. It must **not** restore the development bootstrap password (`hamsuadmin`) and must **not** introduce a fixed production recovery password.
4. Credentials are updated through the supported Admin IdP credential-storage mechanism; plaintext passwords are never stored.
5. The temporary credential is delivered only through an appropriately protected operator channel (for example a mode-restricted file writable only to the operator). It must **not** appear in ordinary application logs, audit records, command-line arguments, CI output, or source control.
6. The temporary credential is usable only for the **restricted setup journey**, with a bounded lifetime, and must not remain usable after successful password replacement.
7. Recovery invalidates existing sessions, refresh tokens, remembered authentication, pending setup challenges, and the previous TOTP enrollment for this account. Previously issued access tokens must not retain administrative access after recovery.
8. After recovery, the administrator must change the temporary password, enroll a **new** TOTP authenticator, and successfully verify it before normal Admin Panel access resumes (same enforced sequence as §1.4).
9. Concurrent recovery attempts must not leave contradictory credential or setup state. Failures across Admin DB and IdP must fail closed and report incomplete recovery clearly.

### 2.5 What this does not approve

- Creating a second Super Admin.
- Promoting another account to Super Admin.
- Deleting and recreating the Super Admin account.
- Broader account replacement, succession, or identity-transfer workflows beyond resetting access to the **existing** account.
- Self-service password or TOTP recovery without server-operator intervention.

### 2.6 Acceptance criteria

| ID | Criterion |
|---|---|
| SA-RC-01 | Recovery targets and preserves the existing singleton account identifier; account count remains one Super Admin. |
| SA-RC-02 | Recovery refuses missing, ambiguous, or singleton-violating states without creating an account. |
| SA-RC-03 | Recovery invalidates the old password, old TOTP enrollment, and pre-recovery authenticated sessions/tokens. |
| SA-RC-04 | A recovered account remains restricted until password replacement and new verified TOTP succeed. |
| SA-RC-05 | Failed or concurrent recovery cannot produce an unlocked or inconsistent account; incomplete recovery is reported. |
| SA-RC-06 | Temporary credentials are not written to ordinary logs, audit payloads, CI output, or source control. |
| SA-RC-07 | Audit records capture recovery attempt/outcome with target account and available operator attribution, without secrets. |

### 2.7 Operational artifacts

- Recovery command and runbook: `Docs/operations-runbooks.md` (Super Admin recovery section) and `scripts/admin-super-admin-recover.sh`.
- Development/isolation tests may exercise recovery; do **not** run destructive recovery against an active production administrator account for smoke testing.

---

## 3. Reserved — additional Super Admin stories

Additional Super Admin user stories will be appended here when explicitly approved. Until then, do not invent Admin operator scenarios in this file, `admin-panel.md`, or implementation surfaces.
