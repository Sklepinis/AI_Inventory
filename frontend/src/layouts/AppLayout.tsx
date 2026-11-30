import {
  Bell, Boxes, Camera, ChevronDown, ChevronRight, History, LayoutDashboard, ListChecks, MapPin, Menu, Moon, MoreHorizontal,
  LogOut, Plus, Radio, ScanSearch, Search, Settings, Sun, Tags, UserCog, Users, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import Avatar from "../components/Avatar";
import { useAuth } from "../hooks/useAuth";
import { useMonitor } from "../hooks/useMonitor";
import { useTheme } from "../hooks/useTheme";
import { http } from "../services/api";
import { Item } from "../types";

const GROUPS = [
  { title: "Main", items: [
    { to: "/", label: "Overview", icon: LayoutDashboard },
    { to: "/inventory", label: "Inventory", icon: Boxes },
    { to: "/recognition", label: "AI recognition", icon: ScanSearch },
    { to: "/monitoring", label: "Camera monitoring", icon: Camera },
  ] },
  { title: "History", items: [
    { to: "/recognition-history", label: "Recognition history", icon: ListChecks },
    { to: "/inventory-history", label: "Inventory history", icon: History },
  ] },
  { title: "Management", items: [
    { to: "/categories", label: "Categories", icon: Tags },
    { to: "/locations", label: "Storage locations", icon: MapPin },
    { to: "/users", label: "Users", icon: Users, admin: true },
  ] },
];
const TITLES: Record<string, string> = {
  ...Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.to, i.label]))),
  "/profile": "My profile",
  "/settings": "Settings",
};
const TABS = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/inventory", label: "Inventory", icon: Boxes },
  { to: "/recognition", label: "Recognise", icon: ScanSearch, main: true },
  { to: "/monitoring", label: "Monitoring", icon: Camera },
];

function Logo() {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-400 to-brand-700 text-white shadow-[0_8px_18px_-6px_rgb(59_102_232/.8)]">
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
          <span className="block text-[11px] text-slate-500">{user.role === "admin" ? "Administrator" : "User"}</span>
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
            </div>
          </div>
          <div className="pt-1.5">
            <Link role="menuitem" to="/profile" className={item}><UserCog className="h-4 w-4" /> Edit profile</Link>
            <button role="menuitem" onClick={toggleTheme} className={`${item} sm:hidden`}>
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />} {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <button role="menuitem" onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-red-600 hover:bg-red-50"><LogOut className="h-4 w-4" /> Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NavItems({ onNavigate, running }: { onNavigate?: () => void; running: boolean }) {
  const { isAdmin } = useAuth();
  return (
    <nav aria-label="Main navigation" className="space-y-6">
      {GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !("admin" in i && i.admin) || isAdmin) })).map((g) => (
        <div key={g.title}>
          <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</div>
          <div className="space-y-0.5">
            {g.items.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate}
                       className={({ isActive }) => `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                         isActive ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"}`}>
                {({ isActive }) => <>
                  {isActive && <span className="absolute -left-3 top-2 h-6 w-1 rounded-r-full bg-brand-600" />}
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
  const { isAdmin } = useAuth();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const running = state === "running";
  const title = TITLES[pathname] ?? "";

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[272px_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 overflow-y-auto border-r border-slate-200/70 bg-white/80 px-5 py-6 backdrop-blur lg:flex">
        <Logo />
        <div className="flex-1 pl-0"><NavItems running={running} /></div>
        <ModelStatus />
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200/60 bg-white/80 py-2 pl-4 pr-2 backdrop-blur sm:pl-6 sm:pr-2.5 lg:pl-8 lg:pr-3">
          <button className="btn !p-2.5 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu className="h-[18px] w-[18px]" /></button>
          <div className="hidden text-sm font-medium text-slate-400 xl:block">{title}</div>
          <form className="relative ml-4 hidden max-w-md flex-1 sm:block" role="search"
                onSubmit={(e) => { e.preventDefault(); nav(`/inventory?q=${encodeURIComponent(q.trim())}`); }}>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input !rounded-full !pl-10" placeholder="Search inventory…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" />
          </form>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button className="btn !p-2.5 sm:hidden" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search" aria-expanded={searchOpen}>
              <Search className="h-[18px] w-[18px]" />
            </button>
            {running && <Link to="/monitoring" className="pill hidden bg-red-50 text-red-700 sm:inline-flex"><Radio className="h-3.5 w-3.5 animate-pulse" /> Monitoring</Link>}
            <Link to="/recognition" aria-label="New recognition" title="New recognition" className="btn btn-primary !p-2.5 sm:!px-3.5 sm:!py-2">
              <Plus className="h-[18px] w-[18px] sm:h-4 sm:w-4" /><span className="hidden sm:inline">New recognition</span>
            </Link>
            <button className="btn hidden !p-2.5 sm:inline-flex" onClick={toggle} aria-label={theme === "dark" ? "Light mode" : "Dark mode"}>
              {theme === "dark" ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            <Bell_ />
            {isAdmin && (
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
        <main className="mx-auto max-w-[1400px] p-4 pb-28 sm:p-6 lg:p-8 lg:pb-10"><Outlet /></main>
      </div>

      {/* Bottom navigation for phones */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/70 bg-white/90 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur lg:hidden" aria-label="Quick navigation">
        <div className="mx-auto grid max-w-md grid-cols-5 items-end">
          {TABS.map(({ to, label, icon: Icon, main }) => (
            <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium ${main ? "" : isActive ? "text-brand-600" : "text-slate-400"}`}>
              {main ? (
                <span className="-mt-6 grid h-14 w-14 place-items-center rounded-full bg-brand-600 text-white shadow-[0_10px_24px_-6px_rgb(59_102_232/.8)] ring-4 ring-white dark:ring-slate-100"><Icon className="h-6 w-6" /></span>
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
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col gap-6 overflow-y-auto bg-white p-5 shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between"><Logo /><button onClick={() => setDrawer(false)} aria-label="Close"><X className="h-5 w-5 text-slate-500" /></button></div>
            <div className="flex-1"><NavItems running={running} onNavigate={() => setDrawer(false)} /></div>
            <ModelStatus />
          </aside>
        </div>
      )}
    </div>
  );
}
