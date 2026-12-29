import { CommunicationsPage } from "../../components/communications/live-page";
import { Incidents, type Incident } from "../../components/communications/operations";
import { communicationsService } from "../../lib/communications-client";

const load = () => communicationsService<Incident[]>("incidents?limit=100");

export default function IncidentLogPage() {
  return (
    <CommunicationsPage title="رخدادهای عملیاتی" support="تاریخچهٔ اختلال همگام‌سازی و یادآوری" permission="communications:view" load={load}>
      {(incidents, can) => <Incidents can={can} incidents={incidents} />}
    </CommunicationsPage>
  );
}
