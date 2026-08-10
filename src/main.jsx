import React from "react";
import ReactDOM from "react-dom/client";
import Dashboard from "../app/page.jsx";
import NativeUpdateManager from "./components/NativeUpdateManager.jsx";
import PrivateErrorMonitor from "./components/PrivateErrorMonitor.jsx";
import "../app/globals.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Dashboard />
    <NativeUpdateManager />
    <PrivateErrorMonitor />
  </React.StrictMode>
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}
