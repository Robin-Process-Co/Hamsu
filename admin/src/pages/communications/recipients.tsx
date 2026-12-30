import { useCallback, useRef } from "react";
import { CommunicationsPage } from "../../components/communications/live-page";
import { Contacts, Groups, Routing, type Contact, type Group, type Route } from "../../components/communications/settings";
import { CommandRefused } from "../../components/communications/sms-providers";
import styles from "../../components/communications/comms.module.css";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { communicationsService as service } from "../../lib/communications-client";
import { useEditedTabs, usePageTab } from "../../lib/use-page-tab";

const TAB_IDS = ["contacts", "groups", "routes"] as const;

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
  const [tab, setTab] = usePageTab(TAB_IDS, "contacts");
  const [edited, mark] = useEditedTabs();
  const contactsEdited = useCallback((on: boolean) => mark("contacts", on), [mark]);
  const groupsEdited = useCallback((on: boolean) => mark("groups", on), [mark]);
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
          <div className={styles.stack}>
            <Tabs
              items={[
                { id: "contacts", label: "گیرندگان", count: contacts.length, edited: edited.contacts },
                { id: "groups", label: "گروه‌ها", count: groups.length, edited: edited.groups },
                { id: "routes", label: "مسیر هشدارها" },
              ]}
              value={tab}
              onChange={setTab}
              label="بخش‌های گیرندگان هشدار"
              idBase="recipients"
            />
            <TabPanel idBase="recipients" id="contacts" active={tab === "contacts"}>
              <Contacts can={can} contacts={contacts} groups={groups} groupSummary={false} onEdited={contactsEdited}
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
            </TabPanel>
            <TabPanel idBase="recipients" id="groups" active={tab === "groups"}>
              <Groups can={can} contacts={contacts} groups={groups} onEdited={groupsEdited}
                onAddGroup={(name) => change("groups", { name })}
                onGroupActive={(groupId, active) => change(`groups/${groupId}/active`, { active })}
                onMember={(groupId, contactId, member) => change(`groups/${groupId}/members`, { contactId, member })} />
            </TabPanel>
            <TabPanel idBase="recipients" id="routes" active={tab === "routes"}>
              <Routing can={can} groups={groups} routes={routes}
                onToggle={(route) => change("routes", {
                  ...route,
                  enabled: !routes.some((r) => r.eventType === route.eventType && r.groupId === route.groupId && r.channel === route.channel),
                })} />
            </TabPanel>
          </div>
        );
      }}
    </CommunicationsPage>
  );
}
