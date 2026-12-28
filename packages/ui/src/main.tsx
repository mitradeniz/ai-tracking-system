import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { desktop } from "./api.ts";
import { App } from "./App.tsx";
import { markDesktop } from "./appearance.ts";
import { EyeApp } from "./Eye.tsx";
import { MiniApp } from "./Mini.tsx";
import { paceAnimations, RING_FPS } from "./pace.ts";
import "./styles.css";

const query = new URLSearchParams(window.location.search);
const isMini = query.get("mini") === "1";
const isEye = query.get("eye") === "1";
markDesktop();

// Animations stop while the window is hidden or in the background, so an idle window draws nothing.
// The desktop app reports its windows' focus itself; a browser tab uses focus and visibility.
let active: boolean | null = null;
// The app's own windows show the rings of chats at work less often than the screen refreshes; the eye's window has its own pace.
const pace = desktop && !isEye ? paceAnimations(document.documentElement, RING_FPS, true) : null;
const markInactive = () => {
  const inactive = document.hidden || (active === null ? !document.hasFocus() : !active);
  document.documentElement.toggleAttribute("data-inactive", inactive);
  pace?.rest(inactive);
};
desktop?.onActive?.((value) => {
  active = value;
  markInactive();
});
window.addEventListener("focus", markInactive);
window.addEventListener("blur", markInactive);
document.addEventListener("visibilitychange", markInactive);
markInactive();
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<StrictMode>{isEye ? <EyeApp /> : isMini ? <MiniApp /> : <App />}</StrictMode>);
}
