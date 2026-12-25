/**
 * Who may currently act for an organization is owned by identity-service; this service keeps
 * no registry of representatives. Until that owner is connected, every answer is no.
 */
export type Representation = { isCurrentRepresentative(accountId: string, organizationRef: string): Promise<boolean> };

const closed: Representation = { isCurrentRepresentative: async () => false };

let current = closed;

export const setRepresentation = (next: Representation | null): void => {
  current = next ?? closed;
};

/** A failing check is a refusal. */
export const represents = (accountId: string, organizationRef: string): Promise<boolean> =>
  current.isCurrentRepresentative(accountId, organizationRef).then((yes) => yes === true, () => false);
