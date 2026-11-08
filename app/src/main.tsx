import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter, Route, Routes } from "react-router"
import App from "./App"
import { Projection } from "./components/views/projection"
import "./globals.css"

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Route par défaut : L'application */}
        <Route index element={<App />} />

        {/* Route de projection : Ce que le public voit */}
        <Route path="/projection" element={<Projection />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
)
