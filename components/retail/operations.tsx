import {useEffect, useState} from 'react';
import {ArrowRight, ArrowUpRight, CheckCircle2, Database, Download, FileSpreadsheet, ShieldCheck, Upload} from 'lucide-react';
import {useRetail} from '@/lib/retail-context';
import {num} from '@/lib/retail';
import {Badge, Note} from './ui';
import DatasetSummary from './dataset-summary';
import SampleLibrary from './sample-library';

type ImportedDataset = {id: string; name: string; rows: number; createdAt: string; status: 'ready' | 'archived'};

export default function DataPage(){
 const {report,role,openImport,exportRows,api,notice,refreshWorkspace,selectDataset}=useRetail();const meta=report.meta;
 const [imports,setImports]=useState<ImportedDataset[]>([]);
 useEffect(()=>{api('datasets').then(setImports).catch(e=>notice(e.message))},[]);
 const archive=async(d:ImportedDataset)=>{try{await api('datasets/'+d.id,{method:'PATCH',body:JSON.stringify({status:d.status==='ready'?'archived':'ready'})});await refreshWorkspace();setImports(await api('datasets'));if(d.status==='ready'&&meta.id===d.id)selectDataset('uci-retail-ii');notice(d.status==='ready'?'Dataset archived. You can restore it from import history.':'Dataset restored.')}catch(e){notice((e as Error).message)}};
 return <><div className="studio-grid"><section className="panel source-card"><div className="panel-heading"><div className="source-title"><span className="source-icon"><Database size={23}/></span><div><h2>{meta.name}</h2><p>{meta.source}</p></div></div><Badge tone="green"><CheckCircle2 size={12}/>Ready to explore</Badge></div><div className="source-facts"><div><small>Source records</small><strong>{num(meta.rawRows)}</strong></div><div><small>Positive merchandise lines</small><strong>{num(meta.acceptedRows)}</strong></div><div><small>Observation period</small><strong>{meta.from} → {meta.to}</strong></div><div><small>Currency</small><strong>{meta.currency}</strong></div></div><p className="body-copy">{meta.transformations}</p><div className="source-footer"><span><ShieldCheck size={15}/>{meta.license}</span>{meta.sourceUrl&&<a href={meta.sourceUrl} target="_blank" rel="noreferrer">Open original source <ArrowUpRight size={14}/></a>}</div></section><section className="panel studio-import-card" aria-labelledby="studio-import-heading">
   <span className="upload-icon"><Upload size={22} aria-hidden="true"/></span>
   <h2 id="studio-import-heading">Import transactions</h2>
   <p>Choose a CSV, match its columns, then check a preview before importing.</p>
   {role==='manager' ? <button className="button primary" onClick={openImport}>Import a CSV <ArrowRight size={17}/></button>
    : <small>Workspace managers can import transaction data.</small>}
   <small>Up to 20,000 rows · 3 MB · one currency</small>
   <a className="text-button" href="/data/sample-transactions.csv" download>Download a real-data sample <Download size={16}/></a>
  </section></div>
 {meta.id==='uci-retail-ii'?<><SampleLibrary/><DatasetSummary/></>:<><DatasetSummary/><SampleLibrary/></>}
 <section className="panel quality-panel"><div className="panel-heading"><div><h2>Data quality</h2><p>Cleaning decisions stay separate from the source records</p></div><button className="button" onClick={()=>exportRows('meridian-data-quality.csv',['Check','Records','Handling'],report.quality.map(q=>[q.name,q.count,q.handling]))}><Download size={14}/>Export checks</button></div><div className="table-wrap"><table><thead><tr><th>Check</th><th className="numeric">Count</th><th>How it is handled</th></tr></thead><tbody>{report.quality.map(q=><tr key={q.name}><td><strong>{q.name}</strong></td><td className="numeric"><Badge tone={q.count?'amber':'green'}>{num(q.count)}</Badge></td><td className="muted">{q.handling}</td></tr>)}</tbody></table></div><Note>Checks can overlap; their counts are not an additive reconciliation. Original source records are retained separately from the positive-purchase analysis.</Note></section>
 <section className="panel import-history"><div className="panel-heading"><div><h2>Import history</h2><p>Uploaded records and analysis stay in your workspace</p></div><Badge>{imports.length} imports</Badge></div>{imports.length ? <ul className="studio-history">
  {imports.map(dataset => <li key={dataset.id}>
    <div><strong>{dataset.name}</strong><small>{num(dataset.rows)} source rows · {new Date(dataset.createdAt).toLocaleDateString()}</small></div>
    <Badge tone={dataset.status==='ready'?'green':'neutral'}>{dataset.status==='ready'?'Ready':'Archived'}</Badge>
    <div className="studio-history-actions">
      {dataset.status==='ready'&&<button className="text-button" onClick={()=>selectDataset(dataset.id)}>Open <ArrowUpRight size={14}/></button>}
      {role==='manager'&&<button className="text-button archive-button" onClick={()=>archive(dataset)}>{dataset.status==='ready'?'Archive':'Restore'}</button>}
    </div>
  </li>)}
 </ul> : <div className="import-empty"><FileSpreadsheet size={18}/><p>Your imports will appear here. The built-in UCI study is already available.</p></div>}</section>
 <div className="data-bottom"><section className="panel provenance-panel"><h2>Provenance & reproducibility</h2><p>{meta.citation||'Original records supplied by a workspace manager. Confirm that you have permission to analyse and retain them.'}</p><div className="detail-list"><div><span>Source SHA-256</span><code>{meta.sha256}</code></div><div><span>Customer cutoff</span><strong>{meta.asOf}</strong></div><div><span>Basket discovery cutoff</span><strong>{report.mining.discoveryBefore}</strong></div><div><span>Apriori configuration</span><strong>Top {report.mining.topProducts} products · up to {report.mining.maxLength} items</strong></div></div><p className="body-copy">The supplied Python pipeline rebuilds the full study from the original workbook. Interactive CSV imports use the smaller analysis described in the methodology.</p></section><section className="panel boundaries-panel"><h2>What this dataset supports</h2><p>These records support sales BI, customer grouping, repeat-purchase analysis, basket associations and sales forecasting.</p><p>Inventory levels, product costs and campaign outcomes are absent. Stockout prevention, profit optimisation and proven revenue uplift require additional evidence.</p></section></div></>;
}
