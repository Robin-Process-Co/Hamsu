import { CommunicationsPage } from "../../components/communications/live-page";
import { DeliveryMonitor, type Delivery } from "../../components/communications/operations";
import { communicationsService } from "../../lib/communications-client";

const load = () => communicationsService<Delivery[]>("deliveries?limit=100");

export default function DeliveryLogPage() {
  return (
    <CommunicationsPage title="پایش تحویل" support="وضعیت صد ارسال آخر و علت آن" permission="communications:delivery_view" load={load}>
      {(deliveries, can) => <DeliveryMonitor can={can} deliveries={deliveries} />}
    </CommunicationsPage>
  );
}
