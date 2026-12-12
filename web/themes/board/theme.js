// Departure Board extras: a live clock in the gate rail. Returns the function that removes it again.
export function activate() {
  const bar = document.querySelector(".topbar");
  if (!bar) return null;
  const box = document.createElement("div");
  box.className = "board-clock";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = '<span class="bc-l">Local</span><b class="bc-t"></b><span class="bc-l">UTC</span><b class="bc-u"></b>';
  bar.querySelector(".brand")?.after(box);
  const pad = (n) => String(n).padStart(2, "0"), hms = (d, u) => `${pad(u ? d.getUTCHours() : d.getHours())}:${pad(u ? d.getUTCMinutes() : d.getMinutes())}:${pad(u ? d.getUTCSeconds() : d.getSeconds())}`;
  const tick = () => { const d = new Date(); box.querySelector(".bc-t").textContent = hms(d, false); box.querySelector(".bc-u").textContent = hms(d, true); };
  tick();
  const h = setInterval(tick, 1000);
  return () => { clearInterval(h); box.remove(); };
}
