import { useState } from "react";
import { CommunicationsPage } from "../../components/communications/live-page";
import { Incidents, type Incident } from "../../components/communications/operations";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { communicationsService } from "../../lib/communications-client";

const load = () => communicationsService<Incident[]>("incidents?limit=100");

export default function IncidentLogPage() {
  const [failed, setFailed] = useState(false);
  return (
    <CommunicationsPage title="رخدادهای عملیاتی" support="صد رخداد آخر همگام‌سازی و یادآوری" permission="communications:view" load={load}>
      {(incidents, can, reload) => (
        <>
          {failed ? <StatusBanner tone="error">ثبت رسیدگی تأیید نشد. وضعیت رخداد را در فهرست بررسی کنید.</StatusBanner> : null}
          <Incidents
            can={can} incidents={incidents}
            onAcknowledge={(incidentId) => {
              setFailed(false);
              // The list is read again in both cases: it shows what was recorded.
              void communicationsService("incidents/acknowledge", { incidentId }).catch(() => setFailed(true)).then(reload);
            }}
          />
        </>
      )}
    </CommunicationsPage>
  );
}
