import { Routes, Route, Navigate } from "react-router-dom";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import UserPortal from "./pages/UserPortal";
import VolunteerDashboard from "./pages/VolunteerDashboard";
import Dashboard from "./pages/Dashboard";
import { RequireRole } from "./auth/AuthContext";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route
        path="/portal"
        element={
          <RequireRole role="user">
            <UserPortal />
          </RequireRole>
        }
      />
      <Route
        path="/volunteer"
        element={
          <RequireRole role="volunteer">
            <VolunteerDashboard />
          </RequireRole>
        }
      />
      <Route
        path="/dashboard"
        element={
          <RequireRole role="admin">
            <Dashboard />
          </RequireRole>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
