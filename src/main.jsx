import React from "react";
import ReactDOM from "react-dom/client";
import Dashboard from "../app/page.jsx";
import NativeUpdateManager from "./components/NativeUpdateManager.jsx";
import PrivateErrorMonitor from "./components/PrivateErrorMonitor.jsx";
import AppErrorBoundary from "./components/AppErrorBoundary.jsx";
import "../app/globals.css";
import "../app/editorial.css";
import "../app/desaperta-system.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AppErrorBoundary><Dashboard /></AppErrorBoundary>
    <NativeUpdateManager />
    <PrivateErrorMonitor />
  </React.StrictMode>
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}
