import {useEffect, useRef, useState, type RefObject} from 'react';
import {BookOpen, ChevronDown, ChevronRight, LayoutDashboard, LogOut, Menu, PackageCheck, PackagePlus, Search, Settings2, ShoppingBag, X, type LucideIcon} from 'lucide-react';
import ThemeControl from './theme-control';
import {Logo} from './ui';

export const compactWorkspace = '(max-width: 1040px)';

type NavigationProps = {
  page: string;
  go: (page: string) => void;
};

export function WorkspaceSidebar({page, go, open, close, groups, workspaceName, role, actionCount, settings, glossary}: NavigationProps & {
  open: boolean;
  close: () => void;
  groups: {label: string; pages: {name: string; icon: LucideIcon}[]}[];
  workspaceName: string;
  role?: string;
  actionCount: number;
  settings: () => void;
  glossary: () => void;
}) {
  const drawer = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    return () => {document.body.style.overflow = previousOverflow;};
  }, [open]);

  return <>
    {open && <div className="nav-scrim" aria-hidden="true" onClick={close}/>}
    <aside id="primary-sidebar" ref={drawer} aria-label="Primary navigation"
      role={open ? 'dialog' : undefined} aria-modal={open || undefined}
      className={`sidebar workspace-sidebar ${open ? 'open' : ''}`}
      onKeyDown={event => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
        if (event.key === 'Tab') {
          const buttons = drawer.current?.querySelectorAll('button');
          const first = buttons?.[0], last = buttons?.[buttons.length - 1];
          if (event.shiftKey && event.target === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && event.target === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}>
      <div className="sidebar-brand">
        <Logo/>
        <button className="workspace-icon-button drawer-close" ref={closeButton} aria-label="Close navigation" onClick={close}><X size={21}/></button>
      </div>
      <button className="workspace-switch" onClick={settings} aria-label={'Workspace settings for ' + workspaceName}>
        <span className="workspace-icon"><ShoppingBag size={19}/></span>
        <span><strong>{workspaceName}</strong><small>{role === 'analyst' ? 'Analyst' : 'Manager'} workspace</small></span>
        <ChevronDown size={16} aria-hidden="true"/>
      </button>
      {groups.map(group => <div className="navigation-group" key={group.label}>
        <div className="nav-caption">{group.label}</div>
        <nav aria-label={group.label}>{group.pages.map(item => <button key={item.name}
          className={'nav-item ' + (page === item.name ? 'active' : '')} aria-current={page === item.name ? 'page' : undefined}
          onClick={() => go(item.name)}>
          <item.icon size={20} aria-hidden="true"/><span>{item.name}</span>
          {item.name === 'Action board' && actionCount > 0 && <span className="nav-count">{actionCount}</span>}
        </button>)}</nav>
      </div>)}
      <div className="sidebar-bottom">
        <button className="glossary-trigger nav-item" onClick={glossary}><BookOpen size={20} aria-hidden="true"/><span>Glossary</span></button>
      </div>
    </aside>
  </>;
}

export function WorkspaceMobileNavigation({page, go, open, openNavigation}: NavigationProps & {
  open: boolean;
  openNavigation: (button: HTMLButtonElement) => void;
}) {
  const links = [
    {page: 'Overview', label: 'Overview', icon: LayoutDashboard},
    {page: 'Reorder planner', label: 'Reorder', icon: PackagePlus},
    {page: 'Purchase Orders', label: 'Orders', icon: PackageCheck},
  ];
  const moreActive = !links.some(item => item.page === page);
  return <nav className="workspace-mobile-nav" aria-label="Quick navigation">
    {links.map(item => <button key={item.page} onClick={() => go(item.page)} aria-current={page === item.page ? 'page' : undefined}>
      <item.icon size={21} aria-hidden="true"/><span>{item.label}</span>
    </button>)}
    <button aria-label="Open navigation" aria-controls="primary-sidebar" aria-expanded={open}
      className={moreActive ? 'section-active' : undefined} onClick={event => openNavigation(event.currentTarget)}>
      <Menu size={21} aria-hidden="true"/><span>More</span>
    </button>
  </nav>;
}

export type WorkspaceSearchResult = {type: string; title: string; subtitle: string; item: string};

export function WorkspaceHeader({page, open, openNavigation, searchRef, query, setQuery, results, chooseResult, account, role, glossary, settings, logout, busy}: {
  page: string;
  open: boolean;
  openNavigation: (button: HTMLButtonElement) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (query: string) => void;
  results: WorkspaceSearchResult[];
  chooseResult: (result: WorkspaceSearchResult) => void;
  account: string;
  role?: string;
  glossary: () => void;
  settings: () => void;
  logout: () => void;
  busy: boolean;
}) {
  const [searching, setSearching] = useState(false);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const accountTrigger = useRef<HTMLElement>(null);
  const showResults = searching && query.trim().length >= 2;
  const accountName = account.split('@')[0];

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountMenu.current?.contains(event.target)) {
        accountMenu.current?.removeAttribute('open');
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  function useAccountAction(action: () => void) {
    accountMenu.current?.removeAttribute('open');
    accountTrigger.current?.focus();
    action();
  }

  return <header className="topbar workspace-header">
    <div className="workspace-header-location">
      <button className="workspace-icon-button header-nav-toggle" aria-label="Open navigation"
        aria-expanded={open} aria-controls="primary-sidebar" onClick={event => openNavigation(event.currentTarget)}><Menu size={22}/></button>
      <div className="workspace-mobile-brand"><Logo/></div>
      <div className="breadcrumb"><span>Workspace</span><ChevronRight size={15} aria-hidden="true"/><strong>{page}</strong></div>
    </div>
    <div className="global-search workspace-search" role="search"
      onFocus={() => setSearching(true)}
      onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget)) setSearching(false);}}
      onKeyDown={event => {if (event.key === 'Escape') {searchRef.current?.focus(); setSearching(false);}}}>
      <Search size={19} aria-hidden="true"/>
      <input type="search" ref={searchRef} aria-label="Search products and customers" placeholder="Search products and customers"
        value={query} onChange={event => {setQuery(event.target.value); setSearching(true);}}/>
      <kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
      {showResults && <div className="search-popover" aria-label="Search results">
        {results.length ? results.map(result => <button key={result.type + result.item} onClick={() => {
          setSearching(false);
          chooseResult(result);
        }}>
          <span className="search-type">{result.type}</span><strong>{result.title}</strong><small>{result.subtitle}</small>
        </button>) : <p role="status">No products or customers found.</p>}
      </div>}
    </div>
    <details className="workspace-account" ref={accountMenu}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && accountMenu.current?.open) {
          event.preventDefault();
          accountMenu.current.open = false;
          accountTrigger.current?.focus();
        }
      }}>
      <summary ref={accountTrigger} aria-label="Account and preferences">
        <span className="avatar" aria-hidden="true">{accountName[0]?.toUpperCase() || 'M'}</span>
        <strong>{accountName}</strong><ChevronDown size={16} aria-hidden="true"/>
      </summary>
      <div className="account-panel">
        <div className="account-identity"><strong>{account}</strong><small>{role === 'analyst' ? 'Workspace analyst' : 'Workspace manager'}</small></div>
        <div className="account-theme"><span>Appearance</span><ThemeControl/></div>
        <button onClick={() => useAccountAction(settings)}><Settings2 size={18}/>Workspace settings</button>
        <button onClick={() => useAccountAction(glossary)}><BookOpen size={18}/>Open glossary</button>
        <button onClick={() => useAccountAction(logout)} disabled={busy}><LogOut size={18}/>Sign out</button>
      </div>
    </details>
  </header>;
}
