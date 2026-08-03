import DashboardApp from "../../../src/dashboard/DashboardApp";
import { firefoxAuthAdapter } from "../../src/auth/firefox";

export default function App() {
  return <DashboardApp auth={firefoxAuthAdapter} />;
}
