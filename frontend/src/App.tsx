import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Spinner } from "./components/ui";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { MonitorProvider } from "./hooks/useMonitor";
import AppLayout from "./layouts/AppLayout";
import CategoriesPage from "./pages/CategoriesPage";
import DashboardPage from "./pages/DashboardPage";
import InventoryHistoryPage from "./pages/InventoryHistoryPage";
import InventoryPage from "./pages/InventoryPage";
import LocationsPage from "./pages/LocationsPage";
import LoginPage from "./pages/LoginPage";
import MonitoringPage from "./pages/MonitoringPage";
import ProfilePage from "./pages/ProfilePage";
import RecognitionHistoryPage from "./pages/RecognitionHistoryPage";
import RecognitionPage from "./pages/RecognitionPage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage from "./pages/UsersPage";

function AdminOnly({ children }: { children: JSX.Element }) {
  return useAuth().isAdmin ? children : <Navigate to="/" replace />;
}

function Gate() {
  const { user, loading } = useAuth();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner label="Loading…" /></div>;
  if (!user) return <LoginPage />;
  return (
    <MonitorProvider>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="recognition" element={<RecognitionPage />} />
          <Route path="monitoring" element={<MonitoringPage />} />
          <Route path="recognition-history" element={<RecognitionHistoryPage />} />
          <Route path="inventory-history" element={<InventoryHistoryPage />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="locations" element={<LocationsPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="users" element={<AdminOnly><UsersPage /></AdminOnly>} />
          <Route path="settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
          <Route path="*" element={<p className="p-8 text-slate-500">Puslapis nerastas.</p>} />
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
