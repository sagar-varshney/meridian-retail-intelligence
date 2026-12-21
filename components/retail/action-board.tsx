import {useMemo, useState} from 'react';
import {ArrowUpRight, CalendarDays, Download, FileSpreadsheet, Plus, Search} from 'lucide-react';
import {useRetail} from '@/lib/retail-context';
import {reorderDatasetId} from '@/lib/reorder-action';
import {num, type Action} from '@/lib/retail';
import {deliveryDate, storeDate} from '@/lib/purchase-orders';
import {Badge, Empty, Note} from './ui';

const statuses = [{label: 'To do', tone: ''}, {label: 'In progress', tone: 'progress'}, {label: 'Done', tone: 'done'}];
const priorities = ['High', 'Medium', 'Low'];

function TaskCard({action, open, move, overdue}: {
  action: Action;
  open: () => void;
  move: (status: string) => void;
  overdue: boolean;
}) {
  const priority = action.priority === 'High' ? 'rose' : action.priority === 'Medium' ? 'amber' : 'neutral';
  const assigned = Boolean(action.owner && action.owner !== 'Unassigned');

  return <article className="action-card" draggable onDragStart={event => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', action.id);
  }}>
    <div className="action-card-top">
      <Badge tone={priority}>{action.priority} priority</Badge>
      {action.evidence && <span className="evidence-tag"><FileSpreadsheet size={14} aria-hidden="true"/>Evidence</span>}
    </div>
    <h3><button className="action-title" onClick={open}><span>{action.title}</span><ArrowUpRight size={16} aria-hidden="true"/></button></h3>
    {action.description && <p className="task-description">{action.description}</p>}
    <div className="task-meta">
      <span className="owner"><span className="avatar tiny" aria-hidden="true">{assigned ? action.owner[0]?.toUpperCase() : '?'}</span>
        <span>{assigned ? action.owner : 'Unassigned'}</span></span>
      {action.dueDate && <span className={overdue ? 'task-due negative' : 'task-due'}>
        <CalendarDays size={14} aria-hidden="true"/>{overdue ? 'Overdue · ' : 'Due '}<time dateTime={action.dueDate}>{deliveryDate(action.dueDate)}</time>
      </span>}
    </div>
    <label className="task-status">Move to
      <select aria-label={'Move action ' + action.title} value={action.status} onChange={event => move(event.target.value)}>
        {statuses.map(status => <option key={status.label}>{status.label}</option>)}
      </select>
    </label>
  </article>;
}

export default function ActionBoard({reorderOnly, onSource}: {reorderOnly: boolean; onSource: (source: string) => void}) {
  const {actions, openAction, updateAction, draft, exportRows, go} = useRetail();
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('all');
  const [stage, setStage] = useState('all');
  const today = storeDate();
  const query = search.trim().toLowerCase();
  const create = () => reorderOnly ? go('Reorder planner') : draft();
  const filtered = useMemo(() => actions.filter(action =>
    (priority === 'all' || action.priority === priority) &&
    [action.title, action.owner, action.evidence, action.description].join(' ').toLowerCase().includes(query)), [actions, priority, query]);
  const groups = statuses.map(status => ({...status, tasks: filtered.filter(action => action.status === status.label)}));
  const sections = stage === 'all' ? groups : groups.filter(group => group.label === stage);
  const visible = stage === 'all' ? filtered : filtered.filter(action => action.status === stage);
  const hasFilters = Boolean(query || priority !== 'all' || stage !== 'all');

  return <>
    <div className="panel board-controls">
      <div className="board-toolbar">
        <label className="board-search">Search tasks
          <span className="input-search"><Search size={17} aria-hidden="true"/>
            <input type="search" aria-label="Search actions" placeholder="Title, owner or evidence" value={search} onChange={event => setSearch(event.target.value)}/>
          </span>
        </label>
        <label>Source<select aria-label="Action source" value={reorderOnly ? reorderDatasetId : 'dataset'} onChange={event => {
          setStage('all');
          onSource(event.target.value);
        }}><option value="dataset">Current dataset</option><option value={reorderDatasetId}>Reorder planner</option></select></label>
        <label>Priority<select aria-label="Action priority" value={priority} onChange={event => setPriority(event.target.value)}>
          <option value="all">All priorities</option>{priorities.map(value => <option key={value}>{value}</option>)}
        </select></label>
      </div>
      <div className="board-filter-row">
        <div className="board-status-filters" role="group" aria-label="Filter tasks by status">
          <button aria-pressed={stage === 'all'} onClick={() => setStage('all')}>All tasks <strong>{num(filtered.length)}</strong></button>
          {groups.map(group => <button key={group.label} aria-pressed={stage === group.label} onClick={() => setStage(group.label)}>
            <i className={'status-circle ' + group.tone} aria-hidden="true"/>{group.label} <strong>{num(group.tasks.length)}</strong>
          </button>)}
        </div>
        <button className="text-button" onClick={() => exportRows('meridian-actions.csv',
          ['Title','Status','Priority','Owner','Due date','Evidence','Observed outcome'],
          visible.map(action => [action.title, action.status, action.priority, action.owner, action.dueDate, action.evidence, action.outcome]))}>
          <Download size={16}/>Export board
        </button>
      </div>
    </div>
    {!actions.length ? <section className="panel"><Empty title={reorderOnly ? 'No saved reorders' : 'No tasks on this board'}
      text={reorderOnly ? 'Review a quantity in the reorder planner and save it to this board.' : 'Create a task or save an insight from a basket rule, customer profile or forecast.'}>
      <button className="button primary" onClick={create}><Plus size={16}/>{reorderOnly ? 'Open reorder planner' : 'Create your first action'}</button>
    </Empty></section> : !visible.length && hasFilters ? <section className="panel"><Empty title="No matching tasks" text="Try a different search, priority or status.">
      <button className="button" onClick={() => {setSearch(''); setPriority('all'); setStage('all');}}>Clear filters</button>
    </Empty></section> : <div className="kanban" data-single-stage={stage !== 'all'}>
      {sections.map(group => <section className="kanban-column" aria-label={group.label} key={group.label}
        onDragOver={event => {if (event.dataTransfer.types.includes('text/plain')) event.preventDefault();}}
        onDrop={event => {
          event.preventDefault();
          const action = actions.find(item => item.id === event.dataTransfer.getData('text/plain'));
          if (action && action.status !== group.label) void updateAction(action.id, {status: group.label});
        }}>
        <header className="column-heading">
          <h2><i className={'status-circle ' + group.tone} aria-hidden="true"/>{group.label}<span>{num(group.tasks.length)}</span></h2>
          {group.label === 'To do' && <button className="icon-button" aria-label={reorderOnly ? 'Open reorder planner' : 'Create action in To do'} onClick={create}><Plus size={18}/></button>}
        </header>
        <div className="column-cards">{group.tasks.map(action => <TaskCard key={action.id} action={action}
          open={() => openAction(action)} move={status => {if (status !== action.status) void updateAction(action.id, {status});}}
          overdue={action.status !== 'Done' && Boolean(action.dueDate && action.dueDate < today)}/>)}</div>
        {!group.tasks.length && <p className="drop-zone">No tasks in {group.label.toLowerCase()}</p>}
      </section>)}
    </div>}
    <Note>Actions and comments are stored in your workspace. Record observed results in the action detail; a before/after change alone does not establish causation.</Note>
  </>;
}
