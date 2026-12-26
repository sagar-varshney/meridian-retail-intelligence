import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Archive, CalendarDays, Play, Save} from 'lucide-react';
import {deliveryDate, storeDate, type PurchaseOrder} from '@/lib/purchase-orders';
import type {InventorySnapshot, InventorySnapshotSummary, SnapshotInput} from '@/lib/inventory-snapshots';
import {num} from '@/lib/retail';

export type SnapshotApi = {
  list: () => Promise<InventorySnapshotSummary[]>;
  load: (id: string) => Promise<InventorySnapshot>;
  save: (input: SnapshotInput) => Promise<InventorySnapshotSummary>;
};

export default function SavedInventory({api, listOrders, input, manager, busy, setWorking, onSaved, run}: {
  api: SnapshotApi;
  listOrders: () => Promise<PurchaseOrder[]>;
  input?: SnapshotInput;
  manager: boolean;
  busy: boolean;
  setWorking: (working: boolean) => void;
  onSaved: (snapshot: InventorySnapshotSummary) => void;
  run: (snapshot: InventorySnapshot, orders: PurchaseOrder[], date: string, sampleOrder?: string) => void;
}) {
  const [history, setHistory] = useState<InventorySnapshotSummary[]>([]);
  const [selected, setSelected] = useState('');
  const [date, setDate] = useState('');
  const [sampleOrders, setSampleOrders] = useState<PurchaseOrder[]>([]);
  const saving = useRef(false);
  const [sampleOrder, setSampleOrder] = useState('');
  const [sample, setSample] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(true);
  const [initialError, setInitialError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = history.find(snapshot => snapshot.id === selected);
  const today = storeDate();
  const isSample = Boolean(input?.sample || sample);

  function select(snapshot?: InventorySnapshotSummary) {
    setSelected(snapshot?.id ?? '');
    setDate(snapshot ? (snapshot.sample ? snapshot.asOf : today) : '');
    setSampleOrder('');
  }

  useEffect(() => {
    let current = true;
    api.list().then(items => {
      if (!current) return;
      setHistory(items);
      select(items.find(item => !item.sample) ?? items[0]);
    }).catch((cause: Error) => {if (current) setInitialError(cause.message);})
      .finally(() => {if (current) setPending(false);});
    return () => {current = false;};
  }, [api]);

  useEffect(() => {
    if (!active?.sample) return;
    let current = true;
    listOrders().then(orders => {
      if (current) setSampleOrders(orders.filter(order => order.sample && order.placedOn));
    }).catch((cause: Error) => {if (current) setError(cause.message);});
    return () => {current = false;};
  }, [active?.sample, listOrders]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!input || !manager || pending || busy || saving.current || (!isSample && !confirmed)) return;
    saving.current = true;
    setWorking(true);
    setPending(true);
    setError('');
    setNotice('');
    try {
      const snapshot = await api.save({...input, sample: isSample});
      setHistory(previous => [snapshot, ...previous.filter(item => item.id !== snapshot.id)]
        .sort((a, b) => b.asOf.localeCompare(a.asOf) || b.createdAt.localeCompare(a.createdAt)));
      select(snapshot);
      onSaved(snapshot);
      setNotice('Snapshot saved. You can reopen it from this workspace on another device.');
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      saving.current = false;
      setWorking(false);
      setPending(false);
    }
  }

  async function replan(event: FormEvent) {
    event.preventDefault();
    if (!active || pending || busy || saving.current) return;
    saving.current = true;
    setWorking(true);
    setPending(true);
    setError('');
    setNotice('');
    try {
      const [snapshot, orders] = await Promise.all([api.load(active.id), listOrders()]);
      run(snapshot, orders, date, sampleOrder || undefined);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      saving.current = false;
      setWorking(false);
      setPending(false);
    }
  }

  return <section id="saved-stock-counts" className="panel reorder-panel saved-inventory" aria-labelledby="saved-inventory-heading">
    <div className="panel-heading">
      <div><h2 id="saved-inventory-heading"><Archive size={19} aria-hidden="true"/> Saved inventory snapshots</h2>
        <p>Reuse dated sales and stock CSVs from this workspace. Each workspace represents one store.</p></div>
    </div>
    <div className="snapshot-controls">
      {initialError ? <p role="alert">{initialError}</p> : <>
        {history.length > 0 ? <form className="snapshot-form" onSubmit={replan}>
          <label>Saved stock count<select value={selected} disabled={pending || busy} onChange={e => select(history.find(item => item.id === e.target.value))}>
            {history.map(item => <option key={item.id} value={item.id}>{deliveryDate(item.asOf)} · {item.sample ? 'Sample' : 'Store'} · {num(item.skuCount)} SKUs · saved {new Date(item.createdAt).toLocaleString()}</option>)}
          </select></label>
          {active && <>
            <label>Plan as of<input type="date" value={date} required min={active.asOf} max={active.sample ? undefined : today}
              disabled={pending || busy} onChange={e => setDate(e.target.value)}/></label>
            {active.sample && sampleOrders.length > 0 && <label>Sample purchase order<select value={sampleOrder} disabled={pending || busy} onChange={e => setSampleOrder(e.target.value)}>
              <option value="">Use the stock count only</option>
              {sampleOrders.map(order => <option key={order.id} value={order.id}>{order.supplier} · #{order.id.slice(0, 8)}</option>)}
            </select></label>}
            <button className="button primary" disabled={pending || busy}><Play size={16}/>Run saved snapshot</button>
          </>}
          <p className="snapshot-note"><CalendarDays size={16} aria-hidden="true"/>This estimate adds receipts after the count. It uses sales through the count date. For a current stock position, upload a new count that reflects recent sales and other stock changes.</p>
        </form> : <p>{pending ? 'Loading saved stock counts…' : 'No stock counts saved in this workspace yet.'}</p>}
        {manager && input && <form className="snapshot-form snapshot-save" onSubmit={save}>
          <label className="purchase-include"><input type="checkbox" checked={isSample} disabled={Boolean(input.sample) || pending || busy}
            onChange={e => {setSample(e.target.checked);setConfirmed(false);}}/><span>Save as sample data for practice</span></label>
          {!isSample && <label className="purchase-include"><input type="checkbox" checked={confirmed} disabled={pending || busy}
            onChange={e => setConfirmed(e.target.checked)}/>
            <span>This end-of-day count includes receipts dated through the count date. Its CSV incoming units exclude all orders tracked in Meridian.</span></label>}
          <button className="button" disabled={pending || busy || (!isSample && !confirmed)}><Save size={16}/>Save inventory snapshot</button>
        </form>}
      </>}
      {error && <p className="negative" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  </section>;
}
