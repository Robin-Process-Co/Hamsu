import { useRef } from "react";
import { CommunicationsPage } from "../../components/communications/live-page";
import { Contacts, Groups, Routing, type Contact, type Group, type Route } from "../../components/communications/settings";
import { CommandRefused } from "../../components/communications/sms-providers";
import { communicationsService as service } from "../../lib/communications-client";

type Data = { contacts: Contact[]; groups: Group[]; routes: Route[] };

async function load(): Promise<Data> {
  const [book, routes] = await Promise.all([
    service<{ contacts: Contact[]; groups: Group[] }>("contacts"),
    service<Route[]>("routes"),
  ]);
  return { ...book, routes };
}

export default function RecipientsPage() {
  // The id of the code sent last, per contact and channel. It is not the code.
  const sent = useRef(new Map<string, string>());
  return (
    <CommunicationsPage title="گیرندگان هشدار" support="گیرندگان، گروه‌ها و مسیر هر هشدار" permission="communications:view" load={load}>
      {({ contacts, groups, routes }, can, reload) => {
        // Read again after a refusal too: the list may have changed under the operator.
        const change = async (path: string, body: unknown) => {
          try {
            await service(path, body);
          } finally {
            await reload();
          }
        };
        return (
          <>
            <Contacts can={can} contacts={contacts} groups={groups} groupSummary={false}
              onAdd={(input) => change("contacts", {
                label: input.label, phone: input.phone.trim() || undefined, email: input.email.trim() || undefined,
              })}
              onToggle={(id) => {
                const contact = contacts.find((c) => c.contactId === id);
                return change(`contacts/${id}/active`, { active: !contact?.active, version: contact?.version });
              }}
              onSendCode={async (id, channel) => {
                const answer = await service<{ verificationId: string; outcome: string }>(`contacts/${id}/verification`, { channel });
                // Nothing left: no code to ask for. An unknown outcome may have arrived.
                if (answer.outcome === "refused" || answer.outcome === "unavailable") throw new CommandRefused("VERIFICATION_NOT_SENT");
                sent.current.set(`${id}:${channel}`, answer.verificationId);
              }}
              onConfirm={async (id, channel, code) => {
                try {
                  await service(`contacts/${id}/verification/${sent.current.get(`${id}:${channel}`)}`, { code });
                } catch (error) {
                  // The answer to a right code may be lost: the list says whether the address is verified.
                  const verified = await service<{ contacts: Contact[] }>("contacts").then(
                    (book) => book.contacts.some((c) => c.contactId === id && (channel === "sms" ? c.phoneVerified : c.emailVerified)),
                    () => false,
                  );
                  await reload();
                  if (verified) return true;
                  if (error instanceof CommandRefused && error.code === "VERIFICATION_CODE_WRONG") return false;
                  throw error;
                }
                await reload();
                return true;
              }} />
            <Groups can={can} contacts={contacts} groups={groups}
              onAddGroup={(name) => change("groups", { name })}
              onGroupActive={(groupId, active) => change(`groups/${groupId}/active`, { active })}
              onMember={(groupId, contactId, member) => change(`groups/${groupId}/members`, { contactId, member })} />
            <Routing can={can} groups={groups} routes={routes}
              onToggle={(route) => change("routes", {
                ...route,
                enabled: !routes.some((r) => r.eventType === route.eventType && r.groupId === route.groupId && r.channel === route.channel),
              })} />
          </>
        );
      }}
    </CommunicationsPage>
  );
}
