// Back and Forward from the keyboard, as in a browser: in Emplio's own page (main.js) and in the agent's browser tabs
// (pane.js). Alt+←/→ on Windows and Linux, as in Chrome, even in a text box. Cmd+←/→ on a Mac, but not in a text box,
// where it moves the cursor to the start or end of the line. Never when the page used the key itself.
// shortcut: only the top page is covered (no iframes, and a text box inside a shadow DOM looks like a non-text element); upgrade if a site needs it.
addEventListener("keydown", (e) => {
  const mac = process.platform === "darwin";
  const mine = mac ? e.metaKey && !e.altKey : e.altKey && !e.metaKey;
  if (!mine || e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const at = document.activeElement;
  if (mac && (at?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(at?.tagName))) return;
  e.preventDefault();
  if (e.key === "ArrowLeft") history.back();
  else history.forward();
});
