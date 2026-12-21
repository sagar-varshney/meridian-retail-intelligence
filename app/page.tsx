'use client';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {LayoutDashboard,Users,ShoppingBag,ChartNoAxesCombined,Database,KanbanSquare,ArrowUpRight,ArrowRight,ChevronDown,ChevronRight,Search,Plus,Download,Info,Settings2,Menu,PackagePlus,PackageCheck,BookOpen,LoaderCircle,CheckCircle2,MessageSquare,Trash2,LogOut,Upload,FileSpreadsheet,X} from 'lucide-react';
import {Action,RetailReport,downloadCSV,money,num} from '@/lib/retail';
import {detectMapping,parseCSV} from '@/lib/import-analysis';
import {findSample} from '@/lib/sample-data';
import {RetailContext} from '@/lib/retail-context';
import {Badge,Dialog,Empty,Logo,titleCase} from '@/components/retail/ui';
import ThemeControl from '@/components/retail/theme-control';
import AuthScreen from '@/components/retail/auth-screen';
import {authHeaders,signOut} from '@/lib/auth';
import OverviewPage from '@/components/retail/overview';
import BusinessImpact from '@/components/retail/business-impact';
import CustomersPage from '@/components/retail/customers';
import BasketsPage from '@/components/retail/baskets';
import ForecastsPage from '@/components/retail/forecasts';
import {ActionsPage,DataPage} from '@/components/retail/operations';
import ReorderPlanner from '@/components/retail/reorder-planner';
import {PurchaseOrders,type PurchaseOrderApi} from '@/components/retail/purchase-orders';
import NeedsAttention from '@/components/retail/needs-attention';
import Glossary from '@/components/retail/glossary';
import type {PurchaseOrder} from '@/lib/purchase-orders';
import {reorderDatasetId,type reorderAction} from '@/lib/reorder-action';
import './workspace-operations.css';

const pages=[{name:'Overview',icon:LayoutDashboard,description:'A clearer view of your business, from the details up.'},
 {name:'Customers',icon:Users,description:'Understand the people behind the purchases.'},{name:'Market baskets',icon:ShoppingBag,description:'Find the products your customers bring together.'},
 {name:'Forecasts',icon:ChartNoAxesCombined,description:'Plan ahead with forecasts you can evaluate.'},{name:'Business impact',icon:ChartNoAxesCombined,description:'Evaluate the evidence and test the economics of a decision.'},{name:'Action board',icon:KanbanSquare,description:'Turn a useful insight into your team’s next move.'},
 {name:'Data studio',icon:Database,description:'Know where your numbers come from.'},
 {name:'Reorder planner',icon:PackagePlus,description:'Use sales and stock to plan your next order.'},
 {name:'Purchase Orders',icon:PackageCheck,description:'Track deliveries and record what arrived.'}];

const navGroups = [
 {label:'Workspace',pages:pages.slice(0,4)},
 {label:'Inventory',pages:pages.slice(7)},
 {label:'Operations',pages:pages.slice(4,7)},
];

export default function App(){
 const [page,setPage]=useState(() => {
  const view = new URLSearchParams(window.location.search).get('view');
  return view==='reorder'?'Reorder planner':view==='actions'?'Action board':view==='orders'?'Purchase Orders':'Overview';
 });
 const [orderTarget,setOrderTarget]=useState<{id:string;receipt:boolean}|null>(() => {
  const params=new URLSearchParams(window.location.search);
  const id=params.get('order');
  return params.get('view')==='orders'&&id ? {id,receipt:params.get('receipt')==='1'} : null;
 });
 const [replanOrder,setReplanOrder]=useState<PurchaseOrder|null>(null);
 const [glossary,setGlossary]=useState(false);
 const [boardSource,setBoardSource]=useState(() => new URLSearchParams(window.location.search).get('source')==='reorder'?reorderDatasetId:'dataset');
 const [actionLoadError,setActionLoadError]=useState('');
 const [loadedBoardWorkspace,setLoadedBoardWorkspace]=useState('');
 const [report,setReport]=useState<RetailReport|null>(null),[bootstrap,setBootstrap]=useState<any>(null),[datasetId,setDatasetId]=useState('uci-retail-ii'),[workspaceId,setWorkspaceId]=useState('');
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[signedOut,setSignedOut]=useState(false),[toast,setToast]=useState(''),[menu,setMenu]=useState(false),[query,setQuery]=useState('');
 const [actions,setActions]=useState<Action[]>([]),[actionDraft,setActionDraft]=useState<any>(null),[detail,setDetail]=useState<any>(null),[events,setEvents]=useState<any[]>([]),[comment,setComment]=useState(''),[busy,setBusy]=useState(false);
 const [method,setMethod]=useState(false),[settings,setSettings]=useState(false),[productDetail,setProductDetail]=useState(''),[importOpen,setImportOpen]=useState(false),[importFile,setImportFile]=useState<any>(null),[mapping,setMapping]=useState<Record<string,string>>({}),[currency,setCurrency]=useState('GBP'),[importName,setImportName]=useState('');
 const [customerTarget,setCustomerTarget]=useState<{id:string}|null>(null);
 const [teamEmail,setTeamEmail]=useState(''),[teamRole,setTeamRole]=useState('analyst');const inputRef=useRef<HTMLInputElement>(null),searchRef=useRef<HTMLInputElement>(null),toastTimer=useRef<any>(null);
 const notice=(s:string)=>{setToast(s);clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),5000)};
 const api=async(path:string,options:RequestInit={}):Promise<any>=>{const response=await fetch('/api/'+path,{...options,headers:{'Content-Type':'application/json',...await authHeaders(),...(workspaceId?{'x-workspace-id':workspaceId}:{}),...options.headers}});const value:any=await response.json();if(!response.ok){if(response.status===401)setSignedOut(true);throw new Error(value.error||'Request failed.')}return value};
 const logout=async()=>{setBusy(true);try{await signOut()}catch(e){notice((e as Error).message);setBusy(false)}};
 const refreshWorkspace=async()=>{const data=await api('bootstrap');setBootstrap(data);setWorkspaceId(data.workspaceId);return data};
 const refreshActions=async()=>setActions(await api('actions'));
 const [orderState,setOrderState]=useState<{workspace:string; orders:PurchaseOrder[]; error:string}>({workspace:'',orders:[],error:''});
 const [orderReload,setOrderReload]=useState(0);
 const orderPage=page==='Purchase Orders';
 const ordersRelevant=page==='Overview'||orderPage;
 useEffect(()=>{
  if(!workspaceId||!ordersRelevant)return;
  let active=true;
  api('purchase-orders').then((orders:PurchaseOrder[])=>{
   if(active)setOrderState({workspace:workspaceId,orders,error:''});
  }).catch((cause:Error)=>{
   if(active)setOrderState(previous=>({workspace:workspaceId,orders:previous.workspace===workspaceId?previous.orders:[],error:cause.message}));
  });
  return()=>{active=false};
 },[workspaceId,ordersRelevant,orderPage,orderReload]);
 useEffect(()=>{let active=true;authHeaders().then(headers=>fetch('/api/bootstrap',{headers})).then(async r=>{const value:any=await r.json();if(!active)return;if(r.status===401){setSignedOut(true);return}if(!r.ok)throw new Error(value.error);setBootstrap(value);setWorkspaceId(value.workspaceId)}).catch(e=>active&&setError(e.message)).finally(()=>active&&setLoading(false));return()=>{active=false}},[]);
 useEffect(()=>{if(!bootstrap)return;let active=true;setLoading(true);setError('');setReport(null);authHeaders().then(headers=>fetch(datasetId==='uci-retail-ii'?'/data/retail-demo.json':'/api/reports/'+datasetId,{headers:{...headers,'x-workspace-id':workspaceId}})).then(async r=>{if(!r.ok)throw new Error('The dataset could not be loaded.');return r.json() as Promise<RetailReport>}).then(r=>{if(active)setReport(r)}).catch(e=>active&&setError(e.message)).finally(()=>active&&setLoading(false));return()=>{active=false}},[datasetId,workspaceId,Boolean(bootstrap)]);
 useEffect(()=>{
  if(!workspaceId)return;
  let active=true;
  setActionLoadError('');
  api('actions').then(data=>{if(active)setActions(data)}).catch(e=>{if(active)setActionLoadError(e.message)}).finally(()=>{if(active)setLoadedBoardWorkspace(workspaceId)});
  api('bootstrap').then(data=>{if(active)setBootstrap(data)}).catch(e=>{if(active)notice(e.message)});
  return()=>{active=false};
 },[workspaceId]);
 useEffect(()=>{const listener=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();searchRef.current?.focus()}};document.addEventListener('keydown',listener);return()=>document.removeEventListener('keydown',listener)},[]);
 const go=(next:string,source=boardSource)=>{
  const url=new URL(window.location.href);
  url.searchParams.delete('source');
  url.searchParams.delete('view');
  url.searchParams.delete('order');
  url.searchParams.delete('receipt');
  setOrderTarget(null);
  if(next==='Reorder planner')url.searchParams.set('view','reorder');
  if(next==='Purchase Orders')url.searchParams.set('view','orders');
  if(next==='Action board'){
   url.searchParams.set('view','actions');
   if(source===reorderDatasetId)url.searchParams.set('source','reorder');
   setBoardSource(source);
  }
  if(url.href!==window.location.href)window.history.replaceState(null,'',url);
  setPage(next);
  if(next!=='Customers')setCustomerTarget(null);
  setMenu(false);
  setQuery('');
  window.scrollTo({top:0,behavior:'smooth'});
 };
 const openOrders=(id?:string,receipt=false)=>{
  go('Purchase Orders');
  if(!id)return;
  const url=new URL(window.location.href);
  url.searchParams.set('order',id);
  if(receipt)url.searchParams.set('receipt','1');
  window.history.replaceState(null,'',url);
  setOrderTarget({id,receipt});
 };
 const clearOrderTarget=()=>{
  setOrderTarget(null);
  const url=new URL(window.location.href);
  url.searchParams.delete('receipt');
  window.history.replaceState(null,'',url);
 };
 const draft=(title='',evidence='',description='')=>setActionDraft({title,evidence,description,owner:'Unassigned',priority:'Medium',dueDate:''});
 const searchResults=useMemo(()=>{if(!report||query.trim().length<2)return[];const q=query.toLowerCase();return [...report.products.filter(p=>p.name.toLowerCase().includes(q)||p.product.toLowerCase().includes(q)).slice(0,4).map(p=>({type:'Product',title:titleCase(p.name),subtitle:p.product,item:p.product})),...report.customers.filter(c=>c.id.includes(q)).slice(0,3).map(c=>({type:'Customer',title:'Customer '+c.id,subtitle:c.country,item:c.id}))]},[report,query]);
 const openAction=async(a:Action)=>{try{const value=await api('actions/'+a.id);setDetail(value.action);setEvents(value.events);setComment('')}catch(e){notice((e as Error).message)}};
 const updateAction=async(id:string,patch:any)=>{try{const value=await api('actions/'+id,{method:'PATCH',body:JSON.stringify(patch)});setActions(prev=>prev.map(a=>a.id===id?value:a));if(detail?.id===id){setDetail(value);const data=await api('actions/'+id);setEvents(data.events)}notice('Action updated.')}catch(e){notice((e as Error).message)}};
 const createAction=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);try{const value=await api('actions',{method:'POST',body:JSON.stringify({...actionDraft,datasetId})});setActions(prev=>[value,...prev]);setActionDraft(null);notice('Action added to your board.')}catch(e){notice((e as Error).message)}finally{setBusy(false)}};
 const saveReorderAction=async(payload:ReturnType<typeof reorderAction>,requestId:string)=>{
  const value:Action=await api('actions',{method:'POST',body:JSON.stringify({...payload,requestId})});
  setActions(previous=>[value,...previous.filter(action=>action.id!==value.id)]);
 };
 const chooseFile=async(file:File)=>{try{if(file.size>3_000_000)throw new Error('Choose a CSV smaller than 3 MB.');const text=await file.text(),rows=parseCSV(text);if(rows.length<2)throw new Error('The CSV needs headers and transactions.');if(rows.length>20001)throw new Error('Interactive imports support 20,000 rows. Use the Python pipeline for larger files.');setImportFile({file,text,headers:rows[0],preview:rows.slice(1,4),rows:rows.length-1});setImportName(file.name.replace(/\.csv$/i,''));setMapping(detectMapping(rows[0]));setImportOpen(true)}catch(e){notice((e as Error).message)}};
 const openSample=async(id:string)=>{try{const sample=findSample(id);if(!sample)throw new Error('Sample not found.');const response=await fetch(sample.url);if(!response.ok)throw new Error('The sample could not be loaded. Try downloading the CSV.');const text=await response.text();const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));const hash=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');if(hash!==sample.sha256)throw new Error('The sample failed its source integrity check. Refresh and try again.');setCurrency(sample.currency);await chooseFile(new File([text],sample.filename,{type:'text/csv'}));setImportName(sample.name)}catch(e){notice((e as Error).message)}};
 const importData=async(e:React.FormEvent)=>{e.preventDefault();if(!importFile)return;setBusy(true);try{const value=await api('datasets',{method:'POST',body:JSON.stringify({csv:importFile.text,mapping,name:importName,currency})});await refreshWorkspace();setDatasetId(value.id);setImportOpen(false);setImportFile(null);go('Data studio');notice('Dataset imported and analysed.')}catch(e){notice((e as Error).message)}finally{setBusy(false)}};
 const exportRows=(name:string,headers:string[],rows:any[][])=>{downloadCSV(name,headers,rows);notice('CSV exported.')};
 const exportReport=()=>{if(!report)return;const data={dataset:report.meta,segments:report.segments,clusterQuality:report.clusterQuality,mining:report.mining,forecast:report.forecast,quality:report.quality};const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download='meridian-analysis-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);notice('Analysis report exported. Tables also have individual CSV exports.')};
 const workspaceActions=actions.filter(a=>a.workspaceId===workspaceId);
 const workspaceName=bootstrap?.workspaces?.find((w:{id:string;name:string})=>w.id===workspaceId)?.name||'Retail workspace';
 const activeActions=workspaceActions.filter(a=>a.datasetId===(page==='Action board'&&boardSource===reorderDatasetId?reorderDatasetId:datasetId));
 const product=report?.products.find(p=>p.product===productDetail);
 const isPlanner=page==='Reorder planner';
 const orders=orderState.workspace===workspaceId?orderState.orders:[];
 const ordersLoading=Boolean(workspaceId)&&orderState.workspace!==workspaceId;
 const ordersError=orderState.workspace===workspaceId?orderState.error:'';
 const purchaseApi:PurchaseOrderApi={
  manager:Boolean(workspaceId)&&bootstrap?.workspaceId===workspaceId&&bootstrap.role==='manager',
  list:()=>api('purchase-orders'),
  create:draft=>api('purchase-orders',{method:'POST',body:JSON.stringify(draft)}),
  place:(id,placedOn)=>api('purchase-orders/'+id+'/place',{method:'POST',body:JSON.stringify({placedOn})}),
  receive:(id,receipt)=>api('purchase-orders/'+id+'/receipt',{method:'POST',body:JSON.stringify(receipt)}),
 };
 const updateOrder=(order:PurchaseOrder)=>{
  setOrderState(previous=>({workspace:workspaceId,error:'',
   orders:[order,...(previous.workspace===workspaceId?previous.orders.filter(item=>item.id!==order.id):[])]}));
  setOrderReload(value=>value+1);
 };
 const openBoard=()=>go('Action board',reorderDatasetId);
 if(signedOut)return <AuthScreen/>;
 return <div className="app-shell">{menu&&<div className="nav-scrim" onClick={()=>setMenu(false)}/>}
 <aside id="primary-sidebar" aria-label="Primary navigation" tabIndex={0} className={'sidebar '+(menu?'open':'')}><div className="sidebar-brand"><Logo/></div><button className="workspace-switch" onClick={()=>setSettings(true)}><span className="workspace-icon"><ShoppingBag size={17}/></span><span><strong>{workspaceName}</strong><small>{bootstrap?.role==='analyst'?'Analyst':'Manager'} workspace</small></span><ChevronDown size={14}/></button>{navGroups.map(group=><div className="navigation-group" key={group.label}>
  <div className="nav-caption">{group.label}</div>
  <nav aria-label={group.label}>{group.pages.map(item=><button key={item.name} className={'nav-item '+(page===item.name?'active':'')} aria-current={page===item.name?'page':undefined} onClick={()=>go(item.name)}>
   <item.icon size={18}/><span>{item.name}</span>{page===item.name&&<span className="nav-active-dot"/>}
   {item.name==='Action board'&&workspaceActions.some(a=>a.status!=='Done')&&<span className="nav-count">{workspaceActions.filter(a=>a.status!=='Done').length}</span>}
  </button>)}</nav>
 </div>)}<div className="sidebar-bottom"><button className="glossary-trigger nav-item" onClick={()=>setGlossary(true)}><BookOpen size={18}/><span>Glossary</span></button><button className="profile" onClick={()=>setSettings(true)}><span className="avatar">{bootstrap?.user?.name?.slice(0,1).toUpperCase()||'M'}</span><span><strong>{bootstrap?.user?.name?.split('@')[0]||'Your workspace'}</strong><small>{bootstrap?.role==='analyst'?'Analyst':'Workspace manager'}</small></span><Settings2 size={16}/></button></div></aside>
 <div className="main-shell"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={menu} aria-controls="primary-sidebar" onClick={()=>setMenu(true)}><Menu size={20}/></button><span>Workspace</span><ChevronRight size={13}/><strong>{page}</strong></div><div className="global-search"><Search size={16}/><input ref={searchRef} aria-label="Search products and customers" placeholder="Search products, customers…" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌘ K</kbd>{query.length>=2&&<div className="search-popover">{searchResults.length?searchResults.map((r,i)=><button key={i} onClick={()=>{if(r.type==='Product')setProductDetail(r.item);else{go('Customers');setCustomerTarget({id:r.item})}setQuery('')}}><span className="search-type">{r.type}</span><strong>{r.title}</strong><small>{r.subtitle}</small></button>):<p>No products or customers found.</p>}</div>}</div><ThemeControl/><button className="button header-signout" aria-label="Sign out" disabled={busy} onClick={logout}><LogOut size={15}/><span>Sign out</span></button><button className="top-help" onClick={()=>setGlossary(true)} aria-label="Open glossary"><BookOpen size={18}/></button><span className="avatar small">{bootstrap?.user?.name?.slice(0,1).toUpperCase()||'M'}</span></header>
 <main>{!isPlanner&&<><div className="page-heading"><div><div className="eyebrow">{page==='Overview'?'YOUR BUSINESS AT A GLANCE':page==='Action board'?'FROM INSIGHT TO ACTION':'RETAIL INTELLIGENCE'}</div><h1>{page==='Overview'?'Retail overview':page}</h1><p>{pages.find(p=>p.name===page)?.description}</p></div><div className="heading-actions">{orderPage?<button className="button primary" onClick={()=>go('Reorder planner')}><PackagePlus size={17}/>Plan a reorder</button>:<><button className="button" onClick={exportReport} disabled={!report}><Download size={15}/>Export report</button><button className="button primary" onClick={()=>page==='Data studio'?inputRef.current?.click():page==='Action board'&&boardSource===reorderDatasetId?go('Reorder planner'):draft()} disabled={!report||(page==='Data studio'&&bootstrap?.role!=='manager')}><Plus size={17}/>{page==='Data studio'?'Import data':page==='Action board'&&boardSource===reorderDatasetId?'Plan a reorder':'New action'}</button></>}</div></div>
 {page==='Overview'&&workspaceId&&<NeedsAttention orders={orders} loading={ordersLoading} error={ordersError} manager={purchaseApi.manager} openOrders={openOrders} openReceipt={id=>openOrders(id,true)} openPlanner={()=>go('Reorder planner')}/>}
 {!orderPage&&<div className="dataset-bar"><div className="dataset-select"><span className="dataset-symbol"><Database size={15}/></span><select aria-label="Dataset" value={datasetId} onChange={e=>setDatasetId(e.target.value)}>{(bootstrap?.datasets||[{id:'uci-retail-ii',name:'Online Retail II'}]).map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select><Badge tone="amber">Historical dataset</Badge>{bootstrap?.role==='manager'&&<button className="text-button add-data-shortcut" onClick={()=>inputRef.current?.click()}><Plus size={13}/>Add data</button>}</div><div className="data-provenance"><span className="status-dot"/>{report?`${num(report.meta.acceptedRows)} purchase line items`:'Loading workspace'}<span className="divider"/>{report?`${report.meta.from.slice(0,4)}–${report.meta.to.slice(0,4)}`:'2009–2011'}<button className="icon-button" aria-label="Dataset information" onClick={()=>go('Data studio')}><Info size={14}/></button></div></div>}</>}
 {loading&&(!orderPage||!workspaceId)&&<div className="loading"><LoaderCircle size={28} className="spin"/><h3>Preparing your workspace</h3><p>Loading the transaction study and its analyses.</p></div>}
 {!loading&&error&&(!orderPage||!workspaceId)&&<Empty title="We couldn’t load the workspace" text={error}><button className="button" onClick={()=>window.location.reload()}>Try again</button></Empty>}
 {isPlanner&&workspaceId&&loadedBoardWorkspace===workspaceId&&<ReorderPlanner key={workspaceId}
  board={{save:saveReorderAction,open:openBoard}} purchasing={purchaseApi}
  onOrderCreated={order=>{updateOrder(order);openOrders(order.id)}} onOpenOrders={()=>openOrders()}
  replanOrder={replanOrder} onReplanStarted={()=>setReplanOrder(null)}/>}
 {orderPage&&workspaceId&&<PurchaseOrders key={workspaceId} api={purchaseApi} orders={orders}
  loading={ordersLoading} error={ordersError} reload={()=>{setOrderState(prev=>({...prev,workspace:''}));setOrderReload(value=>value+1)}}
  changed={updateOrder} replanSample={order=>{setReplanOrder(order);go('Reorder planner')}}
  openPlanner={()=>go('Reorder planner')} target={orderTarget} clearTarget={clearOrderTarget}/>}
 {page==='Action board'&&actionLoadError&&<p role="alert" className="negative">Could not load workspace actions. {actionLoadError}</p>}
 {!isPlanner&&!orderPage&&!loading&&report&&<RetailContext.Provider value={{report,datasetId,role:bootstrap?.role,members:bootstrap?.members||[],actions:activeActions,api,notice,go,draft,inspectProduct:setProductDetail,exportRows,refreshActions,openAction,updateAction,openImport:()=>inputRef.current?.click(),openSample,refreshWorkspace,selectDataset:setDatasetId}}><div key={datasetId+'-'+page}>{page==='Overview'?<OverviewPage/>:page==='Customers'?<CustomersPage target={customerTarget}/>:page==='Market baskets'?<BasketsPage/>:page==='Forecasts'?<ForecastsPage/>:page==='Business impact'?<BusinessImpact/>:page==='Action board'?<ActionsPage reorderOnly={boardSource===reorderDatasetId} onSource={source=>go('Action board',source)}/>:<DataPage/>}</div></RetailContext.Provider>}
 <footer className="app-footer"><Logo/><span>Clarity from every transaction.</span><button onClick={()=>setMethod(true)}>Data & methodology <ArrowUpRight size={12}/></button></footer></main></div>
 <input ref={inputRef} type="file" accept=".csv,text/csv" hidden aria-label="Upload transactions CSV" onChange={e=>{if(e.target.files?.[0])chooseFile(e.target.files[0]);e.target.value=''}}/>
 {toast&&<div className="toast" role="status"><CheckCircle2 size={17}/>{toast}<button aria-label="Dismiss notification" onClick={()=>setToast('')}><X size={14}/></button></div>}
 {actionDraft&&<Dialog title="Make your next move" subtitle="Create an action with the evidence behind it." onClose={()=>setActionDraft(null)}><form onSubmit={createAction} className="form"><label>Action title<input autoFocus required maxLength={160} placeholder="e.g. Review the strongest product bundle" value={actionDraft.title} onChange={e=>setActionDraft({...actionDraft,title:e.target.value})}/></label><label>Description<textarea rows={3} value={actionDraft.description} onChange={e=>setActionDraft({...actionDraft,description:e.target.value})} placeholder="What should the team investigate or try?"/></label><label>Supporting evidence<textarea rows={3} value={actionDraft.evidence} onChange={e=>setActionDraft({...actionDraft,evidence:e.target.value})} placeholder="Add the metric, source and observation period."/></label><div className="form-grid"><label>Owner<select value={actionDraft.owner} onChange={e=>setActionDraft({...actionDraft,owner:e.target.value})}><option>Unassigned</option>{bootstrap?.members?.map((m:any)=><option key={m.id}>{m.name}</option>)}</select></label><label>Priority<select value={actionDraft.priority} onChange={e=>setActionDraft({...actionDraft,priority:e.target.value})}>{['High','Medium','Low'].map(p=><option key={p}>{p}</option>)}</select></label><label>Due date<input type="date" value={actionDraft.dueDate} onChange={e=>setActionDraft({...actionDraft,dueDate:e.target.value})}/></label></div><div className="modal-actions"><button type="button" className="button" onClick={()=>setActionDraft(null)}>Cancel</button><button className="button primary" disabled={busy}>{busy?<LoaderCircle size={15} className="spin"/>:<Plus size={15}/>}Create action</button></div></form></Dialog>}
 {detail&&<Dialog title={detail.title} subtitle="Action details & activity" onClose={()=>setDetail(null)} wide><div className="action-detail"><div className="form-grid"><label>Status<select value={detail.status} onChange={e=>updateAction(detail.id,{status:e.target.value})}>{['To do','In progress','Done'].map(s=><option key={s}>{s}</option>)}</select></label><label>Priority<select value={detail.priority} onChange={e=>updateAction(detail.id,{priority:e.target.value})}>{['High','Medium','Low'].map(s=><option key={s}>{s}</option>)}</select></label><label>Owner<select value={detail.owner} onChange={e=>updateAction(detail.id,{owner:e.target.value})}><option>Unassigned</option>{bootstrap?.members?.map((m:any)=><option key={m.id}>{m.name}</option>)}</select></label></div><div className="detail-block"><h4>Description</h4><p>{detail.description||'No description added.'}</p></div><div className="evidence-block"><h4><FileSpreadsheet size={15}/>Supporting evidence</h4><p>{detail.evidence||'No evidence attached yet.'}</p></div><label className="outcome-label">Observed outcome<textarea rows={3} placeholder="Record what happened. A before/after change alone does not prove causation." value={detail.outcome} onChange={e=>setDetail({...detail,outcome:e.target.value})}/></label><button className="button small-button" onClick={()=>updateAction(detail.id,{outcome:detail.outcome})}>Save outcome</button><div className="activity"><h4>Activity & comments</h4>{events.map(event=><div className="activity-item" key={event.id}><span className="avatar tiny">{event.actor[0]?.toUpperCase()}</span><div><strong>{event.actor}</strong><small>{new Date(event.createdAt).toLocaleString()}</small><p>{event.text}</p></div></div>)}</div><form className="comment-form" onSubmit={async e=>{e.preventDefault();setBusy(true);try{await api('comments',{method:'POST',body:JSON.stringify({actionId:detail.id,text:comment})});setComment('');const d=await api('actions/'+detail.id);setEvents(d.events)}catch(e){notice((e as Error).message)}finally{setBusy(false)}}}><input aria-label="Comment" required placeholder="Add a comment…" maxLength={2000} value={comment} onChange={e=>setComment(e.target.value)}/><button className="button primary" disabled={busy}><MessageSquare size={15}/>Post</button></form>{bootstrap?.role==='manager'&&<button className="text-button danger" onClick={async()=>{try{await api('actions/'+detail.id,{method:'DELETE'});setActions(prev=>prev.filter(a=>a.id!==detail.id));setDetail(null);notice('Action deleted.')}catch(e){notice((e as Error).message)}}}><Trash2 size={14}/>Delete action</button>}</div></Dialog>}
 {product&&report&&<Dialog title={titleCase(product.name)} subtitle={'SKU '+product.product+' · Full dataset history'} onClose={()=>setProductDetail('')}><div className="detail-metrics"><div><small>Gross purchases</small><strong>{money(product.revenue,report.meta.currency)}</strong></div><div><small>Units</small><strong>{num(product.units)}</strong></div><div><small>Orders</small><strong>{num(product.orders)}</strong></div></div><p className="body-copy">Recorded from {report.meta.from} to {report.meta.to}. Credits are reported separately. These are historical purchases, not present-day stock levels.</p><div className="modal-actions"><button className="button" onClick={()=>{setProductDetail('');go('Market baskets')}}>Explore basket rules <ArrowRight size={14}/></button><button className="button primary" onClick={()=>{setProductDetail('');draft('Review '+titleCase(product.name),`SKU ${product.product}; ${num(product.orders)} purchase orders; ${money(product.revenue,report.meta.currency)} gross purchases. Source: ${report.meta.name}, ${report.meta.from} to ${report.meta.to}.`)}}>Create action</button></div></Dialog>}
 {importOpen&&importFile&&<Dialog title="Bring your transactions in" subtitle={`${num(importFile.rows)} rows · ${importFile.file.name}`} onClose={()=>setImportOpen(false)} wide><form onSubmit={importData} className="form"><div className="form-grid two"><label>Dataset name<input required value={importName} onChange={e=>setImportName(e.target.value)} maxLength={100}/></label><label>Currency<select value={currency} onChange={e=>setCurrency(e.target.value)}>{['GBP','USD','EUR','INR','AUD','CAD','BRL'].map(c=><option key={c}>{c}</option>)}</select></label></div><div className="scope-note"><Info size={16}/><span>Dates must use YYYY-MM-DD, optionally with a time. Upload merchandise records in one currency. Negative quantities are credits. Maximum 20,000 rows / 3 MB; use the supplied Python pipeline for larger files.</span></div><h4>Match your columns</h4><div className="mapping-grid">{['invoice','product','description','quantity','date','price','customer','country'].map(k=><label key={k}>{titleCase(k)} {['customer','country'].includes(k)?<small>optional</small>:<span className="required">*</span>}<select required={!['customer','country'].includes(k)} value={mapping[k]||''} onChange={e=>setMapping({...mapping,[k]:e.target.value})}><option value="">Select column</option>{importFile.headers.map((h:string)=><option key={h}>{h}</option>)}</select></label>)}</div><div className="table-wrap preview-table"><table><thead><tr>{importFile.headers.map((h:string)=><th key={h}>{h}</th>)}</tr></thead><tbody>{importFile.preview.map((r:string[],i:number)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table></div><div className="modal-actions"><button type="button" className="button" onClick={()=>setImportOpen(false)}>Cancel</button><button className="button primary" disabled={busy}>{busy?<LoaderCircle size={15} className="spin"/>:<Upload size={15}/>}Import & analyse</button></div></form></Dialog>}
 {settings&&<Dialog title="Workspace settings" subtitle="People, permissions and your account" onClose={()=>setSettings(false)}><div className="form"><label>Workspace<select value={workspaceId} onChange={e=>{setWorkspaceId(e.target.value);setDatasetId('uci-retail-ii');setSettings(false)}}>{bootstrap?.workspaces?.map((w:any)=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label><div className="member-list">{bootstrap?.members?.map((m:any)=><div key={m.id}><span className="avatar small">{m.name[0]?.toUpperCase()}</span><span><strong>{m.name}</strong><small>{m.email}{!m.userId?' · Pending first sign-in':''}</small></span><Badge tone={m.role==='manager'?'blue':'neutral'}>{m.role}</Badge></div>)}</div>{bootstrap?.role==='manager'&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);try{const v=await api('members',{method:'POST',body:JSON.stringify({email:teamEmail,role:teamRole})});setTeamEmail('');await refreshWorkspace();notice(v.note)}catch(e){notice((e as Error).message)}finally{setBusy(false)}}}><h4>Add a teammate</h4><p className="body-copy">Membership is matched to their confirmed email. Your teammate can create an account at this website and sign in. No invitation email will be sent.</p><div className="invite-form"><input type="email" required placeholder="Teammate’s email" aria-label="Teammate email" value={teamEmail} onChange={e=>setTeamEmail(e.target.value)}/><select aria-label="Teammate role" value={teamRole} onChange={e=>setTeamRole(e.target.value)}><option value="analyst">Analyst</option><option value="manager">Manager</option></select><button className="button primary" disabled={busy}>Add</button></div></form>}<p className="body-copy">Managers import data, manage membership and delete actions. Analysts explore reports and collaborate on actions.</p><button className="text-button" onClick={logout}><LogOut size={15}/>Sign out</button></div></Dialog>}
 {glossary&&<Glossary page={page} close={()=>setGlossary(false)} openMethod={()=>{setGlossary(false);setMethod(true)}}/>}
 {method&&<Dialog title="The context behind the numbers" subtitle="Methods, source and scope" onClose={()=>setMethod(false)} wide><div className="methodology"><h3>A real transaction study</h3><p>The built-in study uses UCI Online Retail II: a UK giftware retailer, December 2009–December 2011. It contains wholesale customers as well as other buyers. It represents one historical business.</p><h3>Sales & cleaning</h3><p>The original workbook is preserved. Exact duplicate rows are quarantined. The study uses positive-quantity, positive-price merchandise purchases; negative-quantity merchandise credits are shown separately. Merchandise is identified by five-digit stock codes with optional letter suffixes. Sales value is not accounting profit. Missing customer IDs remain in general sales and basket analysis.</p><h3>Customer groups & cohorts</h3><p>RFM means recency, frequency and gross purchase value. The study applies log transforms, standardization and K-means with four groups. Recency is relative to the historical dataset cutoff. Cohorts use first observed purchase, and incomplete future months remain blank.</p><h3>Product associations</h3><p>Apriori discovers frequent sets of up to three products among the 80 most frequent discovery-period items. Rules are selected using records before January 2011 and checked on later records. Support measures prevalence, confidence measures conditional frequency and lift compares with the consequent’s usual frequency. Associations do not establish a campaign’s revenue uplift.</p><h3>Forecast evaluation</h3><p>Weekly observed sales are evaluated chronologically. A model-selection window chooses between simple baselines and a random forest; eight later weeks report error. Forecasts use earlier records only. Missing weeks stay unknown and partial boundary weeks are excluded. The data was explored during feasibility, so the results are a backtest rather than an untouched external benchmark.</p><h3>What the records cannot tell us</h3><p>Stock on hand, lead times, unit costs and campaign outcomes are absent. Actual stockout prevention, optimal replenishment, profit uplift, causal effects and confirmed fraud are outside this study’s claims.</p><h3>Source & attribution</h3><p>Chen, D. (2012). Online Retail II. UCI Machine Learning Repository. CC BY 4.0. The data has been cleaned and aggregated for this application.</p><div className="method-links"><a href="https://archive.ics.uci.edu/dataset/502/online+retail+ii" target="_blank" rel="noreferrer">Official dataset <ArrowUpRight size={14}/></a><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Dataset licence <ArrowUpRight size={14}/></a></div><p className="body-copy">Interactive CSV uploads use a smaller, explicitly labelled analysis: up to four customer groups, two-item basket rules among 40 products, and a rolling-average forecasting baseline when sufficient history exists.</p></div></Dialog>}
 </div>;
}
