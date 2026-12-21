import {ArrowRight, CalendarClock, CheckCircle2, PackageCheck, PackagePlus} from 'lucide-react';
import {deliveryDate, sortPurchaseOrders, storeDate, type PurchaseOrder} from '@/lib/purchase-orders';
import {num} from '@/lib/retail';
import {Badge} from './ui';

const labels = {overdue: 'Overdue', 'due-soon': 'Due within 3 days', partial: 'Partially received'};

export default function NeedsAttention({orders, loading, error, manager, openOrders, openReceipt, openPlanner}: {
  orders: PurchaseOrder[];
  loading: boolean;
  error: string;
  manager: boolean;
  openOrders: (orderId?: string) => void;
  openReceipt: (orderId: string) => void;
  openPlanner: () => void;
}) {
  const deliveries = sortPurchaseOrders(orders, storeDate());
  const pending = deliveries.filter(entry => entry.attention);
  const sample = deliveries.find(entry => entry.order.sample && entry.unitsDue > 0);
  const snapshot = orders.reduce((latest, order) => !order.sample && order.snapshotDate > latest ? order.snapshotDate : latest, '');

  return <section className="panel attention-panel" aria-labelledby="attention-title">
    <div className="attention-heading">
      <div className="attention-title"><span className="attention-icon"><CalendarClock size={19}/></span><h2 id="attention-title">Needs attention</h2></div>
      <button className="text-button" onClick={() => openOrders()}>View purchase orders <ArrowRight size={15}/></button>
    </div>
    <div className="attention-grid">
      <div className="attention-inbox" aria-busy={loading}>
        {error ? <p role="alert" className="negative">Delivery status could not be loaded. Open Purchase Orders to retry.</p>
          : loading ? <p role="status">Checking deliveries…</p>
          : pending.length ? <ul className="attention-list">
            {pending.slice(0, 3).map(({order, unitsDue, attention}) => <li key={order.id}>
              <PackageCheck className="attention-row-icon" size={17} aria-hidden="true"/>
              <div className="attention-order">
                <strong>{order.supplier}</strong>
                <small>{num(unitsDue)} still due · {deliveryDate(order.expectedOn)}</small>
              </div>
              {attention && <Badge tone={attention === 'overdue' ? 'rose' : 'amber'}>{labels[attention]}</Badge>}
              <button className="button small-button" onClick={() => manager ? openReceipt(order.id) : openOrders(order.id)}
                aria-label={`${manager ? 'Record receipt for' : 'View order from'} ${order.supplier}, order ${order.id.slice(0, 8)}`}>
                {manager ? 'Record receipt' : 'View order'}
              </button>
            </li>)}
          </ul> : <div className="attention-empty"><CheckCircle2 size={20} aria-hidden="true"/><div><strong>No deliveries need attention</strong>
            <p>Overdue, upcoming, and partial deliveries appear here.</p></div></div>}
        {pending.length > 3 && <button className="text-button" onClick={() => openOrders()}>View {pending.length - 3} more <ArrowRight size={14}/></button>}
        {!loading && !error && manager && sample && <button className="text-button attention-practice"
          onClick={() => openReceipt(sample.order.id)}>Record a sample receipt <ArrowRight size={14}/></button>}
      </div>
      <div className="attention-stock">
        <PackagePlus size={21} aria-hidden="true"/>
        <div><h3>Stock planning</h3>
          <p>{snapshot ? `Latest stock count used on an order: ${deliveryDate(snapshot)}.` : 'Upload a stock count to get reorder suggestions.'}</p>
        </div>
        <button className="button" onClick={openPlanner}>Open reorder planner <ArrowRight size={15}/></button>
      </div>
    </div>
  </section>;
}
