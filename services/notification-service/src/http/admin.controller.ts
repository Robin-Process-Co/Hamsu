import { Body, Controller, Get, Param, Post, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { adminAuthority, type Permission } from "../admin/authority";
import { acknowledgeIncident, listDeliveries, listIncidents } from "../admin/monitoring";
import {
  listTemplates, previewTemplate, publicationMode, publishDraft, setPublicationMode, restoreVersion, saveDraft, smsLength, templateHistory,
  type Channel, type TemplateLocale,
} from "../admin/templates";
import { createContact, createGroup, setGroupActive, listContacts, listGroups, listRoutes, setContactActive, setMembership, setRoute, updateContactAddress } from "../contacts/registry";
import { confirmVerification, requestVerification } from "../contacts/verification";
import { smtpEmail } from "../delivery/email";
import { failoverSetting, listProviders, providerBalance, selectedSms, setFailover, updateProvider } from "../delivery/sms-providers";
import { checkSmsTest, listSmsTests, sendTestSms } from "../delivery/sms-test";
import { conflict } from "../infra/errors";
import { decideDisruption, listDisruptions, reportDisruption } from "../disruptions/disruptions";
import { publishPolicy, readPolicy, savePolicyDraft } from "../support/policy";
import { messageFigures, supportFigures } from "../reports/figures";
import * as support from "../support/tickets";
import type { Request } from "./session";

const caller = (req: Request, permission: Permission, options?: { sensitive?: boolean }) =>
  adminAuthority().authorize(req, permission, options);
const operator = async (req: Request, permission: Permission, options?: { sensitive?: boolean }) =>
  (await caller(req, permission, options)).operatorId;

type Fields = Record<string, any>;
const paging = (q: Fields) => ({ limit: q.limit === undefined ? undefined : Number(q.limit), before: q.before });

/** Internal Admin surface. No gateway route exists, and the authority port refuses by default. */
@ApiTags("admin")
@Controller("internal/v1/admin")
export class AdminController {
  @Get("incidents")
  async incidents(@Req() req: Request, @Query() q: Fields) {
    await operator(req, "communications:view");
    return listIncidents({ ...paging(q), openOnly: q.openOnly === "true" });
  }

  @Post("incidents/acknowledge")
  @ApiOperation({ summary: "Stop the escalation of one open incident" })
  async acknowledge(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:delivery_retry");
    return acknowledgeIncident(id, body?.incidentId);
  }

  @Get("deliveries")
  async deliveries(@Req() req: Request, @Query() q: Fields) {
    await operator(req, "communications:delivery_view");
    return listDeliveries({ ...paging(q), status: q.status, incidentId: q.incidentId });
  }

  @Post("deliveries/:id/retry")
  @ApiOperation({ summary: "Unavailable until a retry policy is approved" })
  async retry(@Req() req: Request) {
    await operator(req, "communications:delivery_retry");
    throw conflict("RETRY_POLICY_UNRESOLVED", "Manual retry has no approved policy");
  }

  @Get("sms-tests")
  async smsTests(@Req() req: Request) {
    await operator(req, "communications:view");
    return { tests: await listSmsTests() };
  }

  @Post("sms-tests")
  @ApiOperation({ summary: "Send the fixed test SMS once; refused while sending is off" })
  async smsTest(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:channels_manage", { sensitive: true });
    return sendTestSms(id, body?.recipient);
  }

  @Post("sms-tests/:id/check")
  @ApiOperation({ summary: "Read the delivery status of a test SMS; sends nothing" })
  async smsTestCheck(@Req() req: Request, @Param("id") testId: string) {
    await operator(req, "communications:channels_manage");
    return checkSmsTest(testId);
  }

  @Get("sms-providers")
  async smsProviders(@Req() req: Request) {
    await operator(req, "communications:view");
    return { providers: await listProviders(), failover: await failoverSetting() };
  }

  @Post("sms-failover")
  @ApiOperation({ summary: "Turn failover to the second SMS provider on or off" })
  async smsFailover(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:channels_manage", { sensitive: true });
    await setFailover(id, { enabled: body?.enabled, version: body?.version });
  }

  @Post("sms-providers/:key")
  @ApiOperation({ summary: "Sender line, enable and default of an SMS provider; credentials are not set here" })
  async smsProvider(@Req() req: Request, @Param("key") key: string, @Body() body: Fields) {
    const id = await operator(req, "communications:channels_manage", { sensitive: true });
    await updateProvider(id, key, { enabled: body?.enabled, isDefault: body?.isDefault, sender: body?.sender, version: body?.version });
  }

  @Get("sms-providers/:key/balance")
  async smsBalance(@Req() req: Request, @Param("key") key: string) {
    return providerBalance(await operator(req, "communications:channels_manage"), key);
  }

  @Get("disruptions")
  async disruptions(@Req() req: Request) {
    await operator(req, "confirmation_disruption:report");
    return { disruptions: await listDisruptions() };
  }

  @Get("disruptions/pending")
  async pendingDisruptions(@Req() req: Request) {
    await operator(req, "confirmation_disruption:validate");
    return { disruptions: await listDisruptions("reported") };
  }

  @Post("disruptions")
  @ApiOperation({ summary: "Report a disruption that is over, with its interval, reason and evidence" })
  async reportDisruption(@Req() req: Request, @Body() body: Fields) {
    const by = await caller(req, "confirmation_disruption:report", { sensitive: true });
    return reportDisruption(by, {
      scope: body?.scope, startedAt: body?.startedAt, endedAt: body?.endedAt, evidence: body?.evidence, reason: body?.reason, clientKey: body?.clientKey,
    });
  }

  @Post("disruptions/:id/validate")
  @ApiOperation({ summary: "Confirm a reported disruption; its report is published once" })
  async validateDisruption(@Req() req: Request, @Param("id") id: string, @Body() body: Fields) {
    const by = await caller(req, "confirmation_disruption:validate", { sensitive: true });
    await decideDisruption(by, id, "validated", { reason: body?.reason });
  }

  @Post("disruptions/:id/reject")
  async rejectDisruption(@Req() req: Request, @Param("id") id: string, @Body() body: Fields) {
    const by = await caller(req, "confirmation_disruption:validate", { sensitive: true });
    await decideDisruption(by, id, "rejected", { reason: body?.reason });
  }

  @Get("contacts")
  async contacts(@Req() req: Request) {
    await operator(req, "communications:view");
    return { contacts: await listContacts(), groups: await listGroups() };
  }

  @Post("contacts")
  async addContact(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    return { id: await createContact(id, { label: body?.label, phone: body?.phone, email: body?.email }) };
  }

  @Post("contacts/:id/active")
  async activate(@Req() req: Request, @Param("id") contactId: string, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    await setContactActive(id, contactId, body?.active === true, Number(body?.version));
  }

  @Post("contacts/:id/address")
  @ApiOperation({ summary: "Change a phone or email; the verification of the changed channel is lost" })
  async address(@Req() req: Request, @Param("id") contactId: string, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    await updateContactAddress(id, contactId, { phone: body?.phone, email: body?.email }, Number(body?.version));
  }

  @Post("contacts/:id/verification")
  @ApiOperation({ summary: "Send a one-time code (off until CONTACT_VERIFICATION_ENABLED)" })
  async verification(@Req() req: Request, @Param("id") contactId: string, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    return requestVerification(id, contactId, body?.channel, { sms: await selectedSms(), email: smtpEmail });
  }

  @Post("contacts/:id/verification/:verificationId")
  async confirm(
    @Req() req: Request, @Param("id") contactId: string, @Param("verificationId") verificationId: string, @Body() body: Fields,
  ) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    await confirmVerification(id, contactId, verificationId, String(body?.code ?? ""));
  }

  @Post("groups")
  async addGroup(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    return { id: await createGroup(id, body?.name) };
  }

  @Post("groups/:id/members")
  async member(@Req() req: Request, @Param("id") groupId: string, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    await setMembership(id, groupId, body?.contactId, body?.member === true);
  }

  @Post("groups/:id/active")
  async groupActive(@Req() req: Request, @Param("id") groupId: string, @Body() body: Fields) {
    const id = await operator(req, "communications:recipients_manage", { sensitive: true });
    await setGroupActive(id, groupId, body?.active === true);
  }

  @Get("routes")
  async routes(@Req() req: Request) {
    await operator(req, "communications:view");
    return listRoutes();
  }

  @Post("routes")
  async route(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "communications:channels_manage", { sensitive: true });
    await setRoute(id, { eventType: body?.eventType, groupId: body?.groupId, channel: body?.channel === "sms" ? "sms" : "email", enabled: body?.enabled === true });
  }

  @Get("templates")
  async templates(@Req() req: Request) {
    return listTemplates(await operator(req, "communications:view"));
  }

  @Get("templates/publication")
  async publication(@Req() req: Request) {
    const { superAdmin } = await caller(req, "communications:view");
    return { open: process.env.TEMPLATE_PUBLICATION_ENABLED === "true", superAdmin: superAdmin === true, ...(await publicationMode()) };
  }

  @Post("templates/publication")
  @ApiOperation({ summary: "Choose one-person or two-person publication; Super Admin only" })
  async setPublication(@Req() req: Request, @Body() body: Fields) {
    const { operatorId, superAdmin } = await caller(req, "communications:templates_publish", { sensitive: true });
    await setPublicationMode(operatorId, superAdmin === true, body?.twoPerson, Number(body?.version));
  }

  @Post("templates/:key/:channel/draft")
  async draft(@Req() req: Request, @Param("key") templateKey: string, @Param("channel") channel: Channel, @Body() body: Fields) {
    const id = await operator(req, "communications:templates_manage");
    return {
      version: await saveDraft(id, {
        templateKey, channel, locale: body?.locale as TemplateLocale | undefined,
        subject: body?.subject, body: String(body?.body ?? ""), expectedVersion: Number(body?.expectedVersion),
      }),
    };
  }

  @Get("templates/:key/:channel/history")
  async history(@Req() req: Request, @Param("key") templateKey: string, @Param("channel") channel: Channel, @Query("locale") locale?: TemplateLocale) {
    await operator(req, "communications:view");
    return templateHistory({ templateKey, channel, locale });
  }

  /** Renders a text with synthetic values only. Nothing is stored or sent. */
  @Post("templates/:key/:channel/preview")
  async preview(@Req() req: Request, @Param("key") templateKey: string, @Param("channel") channel: Channel, @Body() body: Fields) {
    await operator(req, "communications:view");
    const sms = channel === "sms";
    const out = previewTemplate(
      templateKey, sms ? null : String(body?.subject ?? "").slice(0, 200), String(body?.body ?? "").slice(0, 4000),
      body?.locale as TemplateLocale | undefined,
    );
    return { ...out, sms: sms ? smsLength(out.body) : null };
  }

  @Post("templates/:key/:channel/restore")
  async restore(@Req() req: Request, @Param("key") templateKey: string, @Param("channel") channel: Channel, @Body() body: Fields) {
    const id = await operator(req, "communications:templates_manage");
    return {
      version: await restoreVersion(id, {
        templateKey, channel, locale: body?.locale as TemplateLocale | undefined,
        version: Number(body?.version), expectedVersion: Number(body?.expectedVersion),
      }),
    };
  }

  @Post("templates/:key/:channel/publish")
  async publish(@Req() req: Request, @Param("key") templateKey: string, @Param("channel") channel: Channel, @Body() body: Fields) {
    const { operatorId, superAdmin } = await caller(req, "communications:templates_publish", { sensitive: true });
    // A second switch, so a synthetic or test draft cannot reach recipients by a grant alone.
    if (process.env.TEMPLATE_PUBLICATION_ENABLED !== "true") {
      throw conflict("PUBLICATION_DISABLED", "Template publication is not activated");
    }
    await publishDraft(operatorId, { templateKey, channel, locale: body?.locale as TemplateLocale | undefined }, Number(body?.version), superAdmin === true);
  }

  @Get("support/tickets")
  async tickets(@Req() req: Request) {
    return support.listAssignedTickets(await operator(req, "support:view"));
  }

  @Get("support/unassigned")
  async unassigned(@Req() req: Request) {
    await operator(req, "support:assign");
    return support.listUnassignedTickets();
  }

  @Get("support/tickets/:id")
  async ticket(@Req() req: Request, @Param("id") ticketId: string) {
    return support.operatorConversation(await operator(req, "support:view"), ticketId);
  }

  @Post("support/tickets/:id/messages")
  async message(@Req() req: Request, @Param("id") ticketId: string, @Body() body: Fields) {
    const id = await operator(req, "support:handle");
    return { id: await support.operatorMessage(id, ticketId, { body: body?.body, clientKey: body?.clientKey, internal: body?.internal === true }) };
  }

  @Post("support/tickets/:id/read")
  async seen(@Req() req: Request, @Param("id") ticketId: string, @Body() body: Fields) {
    await support.operatorMarkRead(await operator(req, "support:view"), ticketId, body?.seq);
  }

  @Post("support/tickets/:id/status")
  async status(@Req() req: Request, @Param("id") ticketId: string, @Body() body: Fields) {
    const id = await operator(req, "support:handle");
    await support.setTicketStatus(id, ticketId, body?.status, Number(body?.version));
  }

  @Post("support/tickets/:id/assignee")
  async assign(@Req() req: Request, @Param("id") ticketId: string, @Body() body: Fields) {
    const id = await operator(req, "support:assign");
    await support.assignTicket(id, ticketId, body?.assigneeId, Number(body?.version));
  }

  @Post("support/tickets/:id/classification")
  @ApiOperation({ summary: "Set priority and category; targets are recounted under the ticket's policy version" })
  async classify(@Req() req: Request, @Param("id") ticketId: string, @Body() body: Fields) {
    const id = await operator(req, "support:manage");
    await support.classifyTicket(id, ticketId, { priority: body?.priority, category: body?.category }, Number(body?.version));
  }

  @Get("support/policy")
  @ApiOperation({ summary: "Working calendar and response targets: active version and draft" })
  async policy(@Req() req: Request) {
    await operator(req, "support:manage");
    return readPolicy();
  }

  @Post("support/policy/draft")
  async policyDraft(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "support:manage");
    return { version: await savePolicyDraft(id, body?.document, Number(body?.expectedVersion)) };
  }

  @Post("support/policy/publish")
  @ApiOperation({ summary: "Activate the draft; its author cannot publish it" })
  async policyPublish(@Req() req: Request, @Body() body: Fields) {
    const id = await operator(req, "support:manage", { sensitive: true });
    await publishPolicy(id, Number(body?.version));
  }

  @Get("support/reports")
  async reports(@Req() req: Request) {
    await operator(req, "support:reports_view");
    return support.ticketCounts();
  }

  @Get("support/reports/figures")
  @ApiOperation({ summary: "Support figures of a period; days are in Tehran" })
  async supportFigures(@Req() req: Request, @Query() q: Fields) {
    await operator(req, "support:reports_view");
    return supportFigures({ from: q.from, to: q.to, priority: q.priority, category: q.category, status: q.status });
  }

  @Get("reports/messages")
  @ApiOperation({ summary: "Message and code-message figures of a period; days are in Tehran" })
  async messageFigures(@Req() req: Request, @Query() q: Fields) {
    await operator(req, "communications:delivery_view");
    return messageFigures({ from: q.from, to: q.to, channel: q.channel });
  }
}
