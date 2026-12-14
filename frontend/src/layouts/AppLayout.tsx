import {
  BarChart3, Bell, Boxes, Building2, CalendarClock, ClipboardList, GraduationCap, ScrollText, Camera, Check, ChevronDown, ChevronRight, History, LayoutDashboard, ListChecks, MapPin, Menu, Moon, MoreHorizontal,
  LogOut, Plus, Radio, ScanSearch, Search, Settings, Smartphone, Sun, Tags, UserCog, Users, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import Avatar from "../components/Avatar";
import PhoneAccess from "../components/PhoneAccess";
import { EDIT, useAuth } from "../hooks/useAuth";
import { useMonitor } from "../hooks/useMonitor";
import { useTheme } from "../hooks/useTheme";
import { http } from "../services/api";
import { Item, Organization } from "../types";

/** perm: the tab's permission key (and level); admin/owner: only for those accounts */
interface NavItem { to: string; label: string; icon: typeof Boxes; perm?: string; level?: 1 | 2; admin?: boolean; owner?: boolean; main?: boolean }
const GROUPS: { title: string; items: NavItem[] }[] = [
  { title: "Main", items: [
    { to: "/", label: "Overview", icon: LayoutDashboard, perm: "dashboard" },
    { to: "/inventory", label: "Inventory", icon: Boxes, perm: "inventory" },
    { to: "/stocktakes", label: "Stock-takes", icon: ClipboardList, perm: "inventory.stocktake" },
    { to: "/expiring", label: "Expiring soon", icon: CalendarClock, perm: "inventory" },
    { to: "/recognition", label: "AI recognition", icon: ScanSearch, perm: "recognition", level: 2 },
    { to: "/monitoring", label: "Camera monitoring", icon: Camera, perm: "monitoring" },
  ] },
  { title: "Insights", items: [
    { to: "/reports", label: "Reports", icon: BarChart3, perm: "reports" },
    { to: "/recognition-history", label: "Recognition history", icon: ListChecks, perm: "recognition_history" },
    { to: "/inventory-history", label: "Inventory history", icon: History, perm: "inventory_history" },
  ] },
  { title: "Management", items: [
    { to: "/categories", label: "Categories", icon: Tags, perm: "categories" },
    { to: "/locations", label: "Storage locations", icon: MapPin, perm: "locations" },
    { to: "/teach", label: "Teach the AI", icon: GraduationCap, perm: "categories.teach" },
    { to: "/users", label: "Users & roles", icon: Users, admin: true },
    { to: "/audit", label: "Audit log", icon: ScrollText, admin: true },
    { to: "/organizations", label: "Organizations", icon: Building2, owner: true },
  ] },
];
const TITLES: Record<string, string> = {
  ...Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.to, i.label]))),
  "/profile": "My profile",
  "/settings": "Settings",
};
/** The platform owner's console: monitoring every organization, not working inside one. */
const OWNER_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: "Platform", items: [
    { to: "/", label: "Platform overview", icon: LayoutDashboard },
    { to: "/organizations", label: "Organizations", icon: Building2 },
    { to: "/audit", label: "Audit log", icon: ScrollText },
    { to: "/settings", label: "Platform settings", icon: Settings },
  ] },
];
const OWNER_TABS: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/organizations", label: "Organizations", icon: Building2 },
];
const TABS: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, perm: "dashboard" },
  { to: "/inventory", label: "Inventory", icon: Boxes, perm: "inventory" },
  { to: "/recognition", label: "Recognise", icon: ScanSearch, main: true, perm: "recognition", level: 2 },
  { to: "/reports", label: "Reports", icon: BarChart3, perm: "reports" },
];

function useVisible() {
  const { can, isAdmin, isOwner } = useAuth();
  return (i: NavItem) => (i.owner ? isOwner : i.admin ? isAdmin : !i.perm || can(i.perm, i.level));
}

const ROLE_LABEL = (u: { role: string; role_name: string | null }) =>
  u.role === "owner" ? "Platform owner" : u.role === "admin" ? "Administrator" : u.role_name ?? "User";

/** Which organization you are in (the platform owner is above all of them). */
function OrgBadge() {
  const { user, isOwner } = useAuth();
  const text = isOwner ? "Platform owner" : user?.organization_name;
  if (!text) return null;
  return <span className="hidden max-w-[200px] truncate rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 md:inline" title={isOwner ? "You monitor every organization" : "Your organization"}><Building2 className="mr-1.5 inline h-3.5 w-3.5" />{text}</span>;
}

function Logo() {
  return (
    <div className="flex items-center gap-3">
      <span style={{ background: "var(--hero)" }} className="grid h-9 w-9 place-items-center rounded-xl text-white shadow-[0_8px_18px_-6px_rgb(236_87_120/.8)]">
        <Boxes className="h-[18px] w-[18px]" />
      </span>
      <div className="leading-tight"><div className="font-semibold text-slate-900">AI Inventory</div><div className="text-[11px] text-slate-400">Smart warehouse</div></div>
    </div>
  );
}

function ModelStatus() {
  const [s, setS] = useState<{ model_loaded: boolean; model_error: string | null } | null>(null);
  useEffect(() => {
    const load = () => http.get("/api/health").then((r) => setS(r.data)).catch(() => setS(null));
    load(); const t = setInterval(load, 15000); return () => clearInterval(t);
  }, []);
  const [dot, text] = !s ? ["bg-red-500", "Server unreachable"] : s.model_error ? ["bg-red-500", "Model error"]
    : s.model_loaded ? ["bg-emerald-500", "AI model ready"] : ["bg-amber-500", "Model loading"];
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
      <span className={`h-2 w-2 rounded-full ${dot}`} /> {text}
    </div>
  );
}

function ProfileMenu({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const { user, logout, isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  if (!user) return null;
  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-100";
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu"
              className="flex items-center gap-2.5 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-1 shadow-sm transition hover:bg-slate-50 lg:pr-3">
        <Avatar user={user} size={34} />
        <span className="hidden min-w-0 text-left leading-tight lg:block">
          <span className="block max-w-[140px] truncate text-sm font-semibold text-slate-900">{user.name}</span>
          <span className="block text-[11px] text-slate-500">{ROLE_LABEL(user)}</span>
        </span>
        <ChevronDown className={`hidden h-4 w-4 text-slate-400 transition lg:block ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-pop">
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 pb-3 pt-2">
            <Avatar user={user} size={40} />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold text-slate-900">{user.name}</div>
              <div className="truncate text-xs text-slate-500">{user.email}</div>
              <div className="truncate text-xs text-slate-400">{ROLE_LABEL(user)}{user.organization_name ? ` · ${user.organization_name}` : ""}</div>
            </div>
          </div>
          <div className="pt-1.5">
            <Link role="menuitem" to="/profile" className={item}><UserCog className="h-4 w-4" /> Edit profile</Link>
            <button role="menuitem" onClick={() => { setOpen(false); setPhone(true); }} className={item}><Smartphone className="h-4 w-4" /> Open on phone</button>
            <button role="menuitem" onClick={toggleTheme} className={`${item} sm:hidden`}>
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />} {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <button role="menuitem" onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-red-600 hover:bg-red-50"><LogOut className="h-4 w-4" /> Sign out</button>
          </div>
        </div>
      )}
      {phone && <PhoneAccess onClose={() => setPhone(false)} />}
    </div>
  );
}

function NavItems({ onNavigate, running }: { onNavigate?: () => void; running: boolean }) {
  const visible = useVisible();
  const { isOwner } = useAuth();
  return (
    <nav aria-label="Main navigation" className="space-y-6">
      {(isOwner ? OWNER_GROUPS : GROUPS).map((g) => ({ ...g, items: g.items.filter(visible) })).filter((g) => g.items.length).map((g) => (
        <div key={g.title}>
          <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</div>
          <div className="space-y-0.5">
            {g.items.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate}
                       className={({ isActive }) => `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                         isActive ? "bg-slate-900 text-[rgb(var(--surface))]" : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"}`}>
                {() => <>
                  <Icon className="h-[18px] w-[18px]" aria-hidden /> {label}
                  {to === "/monitoring" && running && <Radio className="ml-auto h-4 w-4 animate-pulse text-red-500" aria-label="Monitoring is running" />}
                </>}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

/** Desktop: dark rounded icon rail; labels appear as tooltips. */
function Rail({ running }: { running: boolean }) {
  const visible = useVisible();
  const { isOwner, user } = useAuth();
  const groups = (isOwner ? OWNER_GROUPS : GROUPS).map((g) => ({ ...g, items: g.items.filter(visible) })).filter((g) => g.items.length);
  return (
    <aside className="sticky top-0 hidden h-screen p-3 pr-0 lg:block">
      <div className="flex h-full w-[76px] flex-col items-center rounded-[1.9rem] bg-rail py-5 shadow-[0_20px_50px_-20px_rgb(0_0_0/.6)]">
        <Link to="/" aria-label="Home" className="grid h-11 w-11 place-items-center rounded-2xl text-white shadow-[0_10px_24px_-8px_rgb(236_87_120/.9)] transition hover:scale-105" style={{ background: "var(--hero)" }}>
          <Boxes className="h-5 w-5" />
        </Link>
        <nav aria-label="Main navigation" className="mt-7 flex flex-1 flex-col items-center gap-1.5">
          {groups.map((g, gi) => (
            <div key={g.title} className="flex flex-col items-center gap-1.5">
              {gi > 0 && <span className="my-2 h-px w-7 bg-white/10" aria-hidden />}
              {g.items.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} end={to === "/"} aria-label={label}
                         className={({ isActive }) => `group relative grid h-11 w-11 place-items-center rounded-2xl transition duration-200 ${
                           isActive ? "bg-white text-[rgb(var(--rail))] shadow-[0_6px_16px_-6px_rgb(0_0_0/.5)]" : "text-white/55 hover:bg-white/10 hover:text-white"}`}>
                  {({ isActive }) => <>
                    <Icon className="h-[19px] w-[19px]" aria-hidden />
                    {isActive && <span className="absolute -right-[13px] h-2 w-2 rounded-full bg-white" aria-hidden />}
                    {to === "/monitoring" && running && <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse rounded-full bg-red-500" aria-label="Monitoring is running" />}
                    <span role="tooltip" className="pointer-events-none absolute left-full z-50 ml-4 -translate-x-1 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold opacity-0 shadow-pop transition duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                          style={{ color: "rgb(var(--surface))" }}>{label}</span>
                  </>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <ModelDot />
        {user && <Link to="/profile" aria-label="My profile" className="mt-3 rounded-full ring-2 ring-white/15 transition hover:ring-white/40"><Avatar user={user} size={40} /></Link>}
      </div>
    </aside>
  );
}

/** AI model state as a small dot in the rail (details in the tooltip). */
function ModelDot() {
  const [s, setS] = useState<{ model_loaded: boolean; model_error: string | null } | null>(null);
  useEffect(() => {
    const load = () => http.get("/api/health").then((r) => setS(r.data)).catch(() => setS(null));
    load(); const t = setInterval(load, 15000); return () => clearInterval(t);
  }, []);
  const [dot, text] = !s ? ["bg-red-500", "Server unreachable"] : s.model_error ? ["bg-red-500", "AI model error"]
    : s.model_loaded ? ["bg-emerald-400", "AI model ready"] : ["bg-amber-400", "AI model loading"];
  return (
    <span className="group relative grid h-9 w-9 place-items-center rounded-xl bg-white/5" aria-label={text}>
      <span className={`h-2.5 w-2.5 rounded-full ${dot} shadow-[0_0_0_4px_rgb(255_255_255/.06)]`} />
      <span role="tooltip" className="pointer-events-none absolute left-full z-50 ml-4 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold opacity-0 shadow-pop transition group-hover:opacity-100" style={{ color: "rgb(var(--surface))" }}>{text}</span>
    </span>
  );
}

function Bell_() {
  const [open, setOpen] = useState(false);
  const [low, setLow] = useState<Item[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  useEffect(() => { http.get("/api/inventory/low-stock").then((r) => setLow(r.data)).catch(() => {}); }, [loc.pathname]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button className="btn relative !p-2.5" aria-label="Notifications" onClick={() => setOpen(!open)}>
        <Bell className="h-[18px] w-[18px]" />
        {low.length > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{low.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-pop">
          <div className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900">Low stock</div>
          {low.length ? (
            <ul className="max-h-72 divide-y divide-slate-100/80 overflow-y-auto">
              {low.slice(0, 8).map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="truncate text-slate-700">{i.name}</span>
                  <span className="whitespace-nowrap text-xs"><b className="text-red-600">{i.quantity}</b> <span className="text-slate-400">/ {i.min_quantity}</span></span>
                </li>
              ))}
            </ul>
          ) : <p className="px-4 py-6 text-center text-sm text-slate-500">All stock levels are fine 🎉</p>}
          {low.length > 0 && <Link to="/inventory?low_stock=1" onClick={() => setOpen(false)} className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-sm font-medium text-brand-700 hover:bg-slate-50">View all <ChevronRight className="h-4 w-4" /></Link>}
        </div>
      )}
    </div>
  );
}

export default function AppLayout() {
  const [drawer, setDrawer] = useState(false);
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const { state } = useMonitor();
  const { can, isOwner } = useAuth();
  const visible = useVisible();
  const tabs = isOwner ? OWNER_TABS : TABS.filter(visible);
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const running = state === "running";
  const title = isOwner ? (pathname === "/" ? "Platform overview" : pathname.startsWith("/organizations") ? "Organizations" : TITLES[pathname] ?? "") : TITLES[pathname] ?? "";

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[88px_1fr]">
      <Rail running={running} />

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 py-3 pl-4 pr-2 backdrop-blur-md sm:pl-6 sm:pr-3 lg:pl-8 lg:pr-6" style={{ background: "rgb(var(--page) / .78)" }}>
          <button className="btn !p-2.5 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu className="h-[18px] w-[18px]" /></button>
          <div className="hidden text-sm font-medium text-slate-400 xl:block">{title}</div>
          {!isOwner && <form className="relative ml-4 hidden max-w-md flex-1 sm:block" role="search"
                onSubmit={(e) => { e.preventDefault(); nav(`/inventory?q=${encodeURIComponent(q.trim())}`); }}>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input !rounded-full !pl-10" placeholder="Search inventory…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" />
          </form>}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!isOwner && <button className="btn !p-2.5 sm:hidden" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search" aria-expanded={searchOpen}>
              <Search className="h-[18px] w-[18px]" />
            </button>}
            {running && <Link to="/monitoring" className="pill hidden bg-red-50 text-red-700 sm:inline-flex"><Radio className="h-3.5 w-3.5 animate-pulse" /> Monitoring</Link>}
            <OrgBadge />
            {!isOwner && can("recognition", EDIT) && <Link to="/recognition" aria-label="New recognition" title="New recognition" className="btn btn-primary !p-2.5 sm:!px-3.5 sm:!py-2">
              <Plus className="h-[18px] w-[18px] sm:h-4 sm:w-4" /><span className="hidden sm:inline">New recognition</span>
            </Link>}
            <button className="btn hidden !p-2.5 sm:inline-flex" onClick={toggle} aria-label={theme === "dark" ? "Light mode" : "Dark mode"}>
              {theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            {!isOwner && <Bell_ />}
            {can("settings") && (
              <NavLink to="/settings" aria-label="Settings" title="Settings"
                       className={({ isActive }) => `btn !p-2.5 ${isActive ? "!border-brand-200 !bg-brand-50 !text-brand-700" : ""}`}>
                <Settings className="h-[18px] w-[18px]" />
              </NavLink>
            )}
            <ProfileMenu theme={theme} toggleTheme={toggle} />
          </div>
        </header>
        {searchOpen && (
          <form className="relative border-b border-slate-200/60 bg-white/80 px-4 py-2 backdrop-blur sm:hidden" role="search"
                onSubmit={(e) => { e.preventDefault(); setSearchOpen(false); nav(`/inventory?q=${encodeURIComponent(q.trim())}`); }}>
            <Search className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input !rounded-full !pl-10" autoFocus placeholder="Search inventory…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" />
          </form>
        )}
        {/* keyed by path: every page fades in when you navigate */}
        <main key={pathname} className="page-enter mx-auto max-w-[1400px] p-4 pb-28 sm:p-6 lg:p-8 lg:pb-10"><Outlet /></main>
      </div>

      {/* Bottom navigation for phones */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/70 bg-white/90 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur lg:hidden" aria-label="Quick navigation">
        <div className="mx-auto grid max-w-md items-end" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
          {tabs.map(({ to, label, icon: Icon, main }) => (
            <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium ${main ? "" : isActive ? "text-brand-600" : "text-slate-400"}`}>
              {main ? (
                <span style={{ background: "var(--hero)" }} className="-mt-6 grid h-14 w-14 place-items-center rounded-full text-white shadow-[0_10px_24px_-6px_rgb(236_87_120/.8)] ring-4 ring-white dark:ring-slate-100"><Icon className="h-6 w-6" /></span>
              ) : <span className="relative"><Icon className="h-5 w-5" />{to === "/monitoring" && running && <span className="absolute -right-1 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-red-500" />}</span>}
              <span className={main ? "text-brand-600" : ""}>{label}</span>
            </NavLink>
          ))}
          <button className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium text-slate-400" onClick={() => setDrawer(true)}>
            <MoreHorizontal className="h-5 w-5" /> More
          </button>
        </div>
      </nav>

      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setDrawer(false)}>
          <div className="anim-fade absolute inset-0 bg-slate-900/50 backdrop-blur-sm" />
          <aside style={{ animation: "slide-in .3s var(--ease) both" }} className="absolute inset-y-0 left-0 flex w-72 flex-col gap-6 overflow-y-auto bg-white p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between"><Logo /><button onClick={() => setDrawer(false)} aria-label="Close"><X className="h-5 w-5 text-slate-500" /></button></div>
            <div className="flex-1"><NavItems running={running} onNavigate={() => setDrawer(false)} /></div>
            <ModelStatus />
          </aside>
        </div>
      )}
    </div>
  );
}
