import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Spinner } from "./components/ui";
import { AuthProvider, EDIT, useAuth } from "./hooks/useAuth";
import { MonitorProvider } from "./hooks/useMonitor";
import AppLayout from "./layouts/AppLayout";
import { Level } from "./types";
import CategoriesPage from "./pages/CategoriesPage";
import DashboardPage from "./pages/DashboardPage";
import InventoryHistoryPage from "./pages/InventoryHistoryPage";
import InventoryPage from "./pages/InventoryPage";
import LocationsPage from "./pages/LocationsPage";
import LoginPage from "./pages/LoginPage";
import MonitoringPage from "./pages/MonitoringPage";
import OrganizationDetailPage from "./pages/OrganizationDetailPage";
import OrganizationsPage from "./pages/OrganizationsPage";
import PlatformOverviewPage from "./pages/PlatformOverviewPage";
import PlatformSettingsPage from "./pages/PlatformSettingsPage";
import ProfilePage from "./pages/ProfilePage";
import RecognitionHistoryPage from "./pages/RecognitionHistoryPage";
import RecognitionPage from "./pages/RecognitionPage";
import ReportPage from "./pages/ReportPage";
import ReportsPage from "./pages/ReportsPage";
import AuditPage from "./pages/AuditPage";
import TeachPage from "./pages/TeachPage";
import ExpiringPage from "./pages/ExpiringPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import StockTakePage, { StockTakesPage } from "./pages/StockTakePage";
import TwoFactorSetupPage from "./pages/TwoFactorSetupPage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage from "./pages/UsersPage";

function AdminOnly({ children }: { children: JSX.Element }) {
  return useAuth().isAdmin ? children : <Navigate to="/" replace />;
}

/** A tab the user's access role does not include is not reachable by URL either. */
function Perm({ k, level, children }: { k: string; level?: Level; children: JSX.Element }) {
  return useAuth().can(k, level) ? children : <NoAccess />;
}

function NoAccess() {
  return (
    <div className="card mx-auto mt-10 max-w-md p-8 text-center">
      <h2>No access</h2>
      <p className="mt-2 text-sm text-slate-500">This page is not part of your access role. Ask your administrator if you need it.</p>
    </div>
  );
}

/** The first page the user may open (the overview may be hidden for them). */
function Home() {
  const { can } = useAuth();
  if (can("dashboard")) return <DashboardPage />;
  const first = [["inventory", "/inventory"], ["recognition", "/recognition"], ["reports", "/reports"],
    ["inventory_history", "/inventory-history"], ["recognition_history", "/recognition-history"],
    ["monitoring", "/monitoring"], ["categories", "/categories"], ["locations", "/locations"]].find(([k]) => can(k));
  return first ? <Navigate to={first[1]} replace /> : <NoAccess />;
}

/** The platform owner works above organizations: monitoring console instead of organization pages. */
function OwnerRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<PlatformOverviewPage />} />
        <Route path="organizations" element={<OrganizationsPage />} />
        <Route path="organizations/:id" element={<OrganizationDetailPage />} />
        <Route path="settings" element={<PlatformSettingsPage />} />
        <Route path="audit" element={<AuditPage platform />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Gate() {
  const { user, loading, isOwner } = useAuth();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner label="Loading…" /></div>;
  if (!user) return window.location.pathname.startsWith("/reset-password") ? <ResetPasswordPage /> : <LoginPage />;
  if (user.mfa_setup_required) return <TwoFactorSetupPage forced />;
  if (isOwner) return <MonitorProvider><OwnerRoutes /></MonitorProvider>; // (the layout reads the monitor state)
  return (
    <MonitorProvider>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Home />} />
          <Route path="inventory" element={<Perm k="inventory"><InventoryPage /></Perm>} />
          <Route path="stocktakes" element={<Perm k="inventory.stocktake"><StockTakesPage /></Perm>} />
          <Route path="stocktakes/:id" element={<Perm k="inventory.stocktake"><StockTakePage /></Perm>} />
          <Route path="expiring" element={<Perm k="inventory"><ExpiringPage /></Perm>} />
          <Route path="recognition" element={<Perm k="recognition" level={EDIT}><RecognitionPage /></Perm>} />
          <Route path="monitoring" element={<Perm k="monitoring"><MonitoringPage /></Perm>} />
          <Route path="recognition-history" element={<Perm k="recognition_history"><RecognitionHistoryPage /></Perm>} />
          <Route path="inventory-history" element={<Perm k="inventory_history"><InventoryHistoryPage /></Perm>} />
          <Route path="reports" element={<Perm k="reports"><ReportsPage /></Perm>} />
          <Route path="reports/:key" element={<Perm k="reports"><ReportPage /></Perm>} />
          <Route path="categories" element={<Perm k="categories"><CategoriesPage /></Perm>} />
          <Route path="locations" element={<Perm k="locations"><LocationsPage /></Perm>} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="users" element={<AdminOnly><UsersPage /></AdminOnly>} />
          <Route path="audit" element={<AdminOnly><AuditPage /></AdminOnly>} />
          <Route path="teach" element={<Perm k="categories.teach"><TeachPage /></Perm>} />
          <Route path="settings" element={<Perm k="settings"><SettingsPage /></Perm>} />
          <Route path="*" element={<p className="p-8 text-slate-500">Page not found.</p>} />
        </Route>
      </Routes>
    </MonitorProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider><Gate /></AuthProvider>
    </BrowserRouter>
  );
}
