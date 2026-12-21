import {useRef, useState, type FormEvent} from 'react';
import {ArrowLeft, ArrowRight, FileSpreadsheet, LoaderCircle, Upload} from 'lucide-react';
import {detectMapping, parseCSV} from '@/lib/import-analysis';
import {num} from '@/lib/retail';
import {Dialog} from './ui';

const maxBytes = 3_000_000;
const maxRows = 20_000;
const currencies = ['GBP', 'USD', 'EUR', 'INR', 'AUD', 'CAD', 'BRL'];
const requiredFields = [
  {key: 'invoice', label: 'Invoice number'},
  {key: 'product', label: 'Product code'},
  {key: 'description', label: 'Product description'},
  {key: 'quantity', label: 'Quantity'},
  {key: 'date', label: 'Transaction date'},
  {key: 'price', label: 'Unit price'},
];
const optionalFields = [{key: 'customer', label: 'Customer ID'}, {key: 'country', label: 'Country'}];
const stepNames = ['Choose file', 'Match columns', 'Review'];

export type ImportRequest = {csv: string; mapping: Record<string, string>; name: string; currency: string};
export type ImportSample = {file: File; name: string; currency: string};

export default function CsvImport({sample, close, importData}: {
  sample?: ImportSample;
  close: () => void;
  importData: (request: ImportRequest) => Promise<void>;
}) {
  const [step, setStep] = useState(0);
  const [file, setFile] = useState(sample?.file);
  const [parsed, setParsed] = useState<{csv: string; headers: string[]; rows: number; preview: string[][]}>();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [name, setName] = useState(sample?.name ?? '');
  const [currency, setCurrency] = useState(sample?.currency ?? 'GBP');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const matched = requiredFields.filter(field => mapping[field.key]).length;

  function changeStep(next: number) {
    setError('');
    setStep(next);
    requestAnimationFrame(() => {
      stepHeading.current?.focus({preventScroll: true});
      stepHeading.current?.scrollIntoView({block: 'start'});
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setError('');

    if (step === 1) {
      if (matched === requiredFields.length) changeStep(2);
      return;
    }

    running.current = true;
    setBusy(true);
    try {
      if (step === 0 && file) {
        if (file.size > maxBytes) throw new Error('Choose a CSV smaller than 3 MB.');
        const csv = await file.text();
        const [headers, ...rows] = parseCSV(csv);
        if (!headers || rows.length < 2) throw new Error('Choose a CSV with column headers and at least two transaction rows.');
        if (rows.length > maxRows) throw new Error('This file has more than 20,000 rows. Use the Python pipeline for larger files.');
        if (headers.some(header => !header.trim()) || new Set(headers).size !== headers.length) {
          throw new Error('CSV column names must be non-empty and unique.');
        }
        if (!parsed) setMapping(detectMapping(headers));
        setParsed({csv, headers, rows: rows.length, preview: rows.slice(0, 3)});
        changeStep(1);
      } else if (step === 2 && parsed) {
        await importData({csv: parsed.csv, mapping, name: name.trim(), currency});
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function chooseFile(next: File) {
    setFile(next);
    setParsed(undefined);
    setError('');
    setName(next.name.replace(/\.csv$/i, '').slice(0, 100));
  }

  const renderField = ({key, label}: {key: string; label: string}, required: boolean) => <label key={key}>
    {label}<select required={required} value={mapping[key] ?? ''} onChange={event => {
      setMapping(previous => ({...previous, [key]: event.target.value}));
    }}>
      <option value="">{required ? 'Select column' : 'Leave unmapped'}</option>
      {parsed?.headers.map(header => <option key={header}>{header}</option>)}
    </select>
  </label>;

  return <Dialog title="Import transactions" subtitle={step > 0 && file && parsed ? `${file.name} · ${num(parsed.rows)} rows` : undefined}
    onClose={() => {if (!running.current) close();}} wide className="operations-dialog import-dialog">
    <form className="form" onSubmit={submit} aria-busy={busy}>
      <ol className="import-steps" aria-label="Import progress">
        {stepNames.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined} data-complete={index < step}>
          <span aria-hidden="true">{index + 1}</span>{label}
        </li>)}
      </ol>
      <fieldset disabled={busy} className="import-fields">
        {step === 0 && <>
          <h3 ref={stepHeading} tabIndex={-1}>Choose a transaction CSV</h3>
          <p>Use one currency and dates like 2026-10-28. Include up to 20,000 rows in a file under 3 MB.</p>
          <label className="import-file-control"><FileSpreadsheet size={20} aria-hidden="true"/>
            <span>Choose CSV file</span>
            <input type="file" aria-label="Upload transactions CSV" accept=".csv,text/csv" onChange={event => {
              const chosen = event.target.files?.[0];
              if (chosen) chooseFile(chosen);
              event.target.value = '';
            }}/>
          </label>
          {file && <p className="import-selected-file" role="status">{file.name}</p>}
          <div className="import-settings">
            <label>Dataset name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)}/></label>
            <label>Currency<select value={currency} onChange={event => setCurrency(event.target.value)}>
              {currencies.map(value => <option key={value}>{value}</option>)}
            </select></label>
          </div>
        </>}
        {step === 1 && <>
          <h3 ref={stepHeading} tabIndex={-1}>Match your columns</h3>
          <p role="status">{matched} of {requiredFields.length} required columns matched. Check the suggested matches and fill in any missing ones.</p>
          <div className="import-mapping">{requiredFields.map(field => renderField(field, true))}</div>
          <details className="import-extra">
            <summary>Optional columns · Customer ID and country</summary>
            <div className="import-mapping">{optionalFields.map(field => renderField(field, false))}</div>
          </details>
        </>}
        {step === 2 && parsed && <>
          <h3 ref={stepHeading} tabIndex={-1}>Review your import</h3>
          <dl className="import-review-facts">
            <div><dt>Dataset</dt><dd>{name.trim()}</dd></div>
            <div><dt>Source rows</dt><dd>{num(parsed.rows)}</dd></div>
            <div><dt>Currency</dt><dd>{currency}</dd></div>
          </dl>
          <details className="import-extra" open>
            <summary>Preview first {parsed.preview.length} rows</summary>
            <div className="table-wrap import-preview" role="region" tabIndex={0} aria-label="CSV preview">
              <table><thead><tr>{parsed.headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
                <tbody>{parsed.preview.map((row, index) => <tr key={index}>{parsed.headers.map((header, column) =>
                  <td key={header}>{row[column]}</td>)}</tr>)}</tbody></table>
            </div>
          </details>
          <p>Meridian stores the original CSV in your workspace and shows duplicates, credits and excluded rows in the import summary.</p>
        </>}
      </fieldset>
      {error && <p className="import-error negative" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} onClick={() => step === 0 ? close() : changeStep(step - 1)}>
          {step > 0 && <ArrowLeft size={16}/>} {step > 0 ? 'Back' : 'Cancel'}
        </button>
        <button className="button primary" disabled={busy || (step === 0 && (!file || !name.trim())) || (step === 1 && matched < requiredFields.length)}>
          {busy ? <LoaderCircle size={17} className="spin"/> : step === 2 ? <Upload size={17}/> : <ArrowRight size={17}/>}
          {busy ? (step === 2 ? 'Importing…' : 'Reading file…') : ['Match columns', 'Review import', 'Import & analyse'][step]}
        </button>
      </div>
    </form>
  </Dialog>;
}
