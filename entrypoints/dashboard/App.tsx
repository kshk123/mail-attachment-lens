import DashboardApp from "../../src/dashboard/DashboardApp";
import { chromeAuthAdapter } from "../../src/auth/chrome-adapter";

export default function App() {
  return <DashboardApp auth={chromeAuthAdapter} />;
}
