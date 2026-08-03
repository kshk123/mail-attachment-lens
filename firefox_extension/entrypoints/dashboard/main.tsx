import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "../../../entrypoints/dashboard/style.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Dashboard root element is missing");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
