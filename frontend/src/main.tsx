import React from "react";
import ReactDOM from "react-dom/client";
import "@alfalab/core-components/vars/index.css";
import "./styles/global.css";
import { App } from "./App";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
