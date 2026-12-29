(() => {
  const WAITLIST_ENDPOINT = "";
  const STORAGE_KEY = "aura_waitlist_email";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // 1. Waitlist sync
  const forms = Array.from(document.querySelectorAll("[data-wl-form]"));
  const setJoined = (email) => {
    forms.forEach((f) => {
      const i = f.querySelector('input[type="email"]');
      const b = f.querySelector('button[type="submit"]');
      const m = f.querySelector("[data-wl-msg]");
      if (i) { i.value = email; i.disabled = true; }
      if (b) { b.textContent = "On the list ✓"; b.disabled = true; }
      if (m) { m.textContent = "You’re on the list — we’ll send your macOS invite soon."; m.classList.remove("is-err"); m.classList.add("is-ok"); }
    });
  };
  try { const s = localStorage.getItem(STORAGE_KEY); if (s) setJoined(s); } catch (_) {}

  forms.forEach((f) => {
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const i = f.querySelector('input[type="email"]');
      const m = f.querySelector("[data-wl-msg]");
      const email = i ? i.value.trim() : "";
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (m) { m.textContent = "Enter a valid email address."; m.classList.add("is-err"); }
        if (i) i.focus();
        return;
      }
      if (WAITLIST_ENDPOINT) {
        try {
          await fetch(WAITLIST_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ email, source: "aura-v4" }) });
        } catch (_) {}
      }
      try { localStorage.setItem(STORAGE_KEY, email); } catch (_) {}
      setJoined(email);
    });
  });

  // 2. Scroll progress & active nav
  const bar = document.getElementById("scrollProgress");
  const links = Array.from(document.querySelectorAll(".nav-links a"));
  const secs = links.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  let raf = false;
  const onScroll = () => {
    raf = false;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (bar) bar.style.width = `${Math.min(100, (window.scrollY / max) * 100).toFixed(2)}%`;
    let cur = "";
    for (const s of secs) if (s.getBoundingClientRect().top <= 200) cur = `#${s.id}`;
    links.forEach((a) => a.classList.toggle("is-on", a.getAttribute("href") === cur));
  };
  window.addEventListener("scroll", () => { if (!raf) { raf = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  // 3. Hero autoplay reel
  const heroTabs = Array.from(document.querySelectorAll("[data-hero]"));
  const heroImgs = Array.from(document.querySelectorAll("[data-hero-img]"));
  const heroCap = document.getElementById("heroCap");
  const heroPause = document.getElementById("heroPause");
  const caps = {
    inspect: "Inspect any site’s designer credit, contrast ratio, palette, and typography in place.",
    note: "Open an Aura Note beside any site and write structured breakdowns without switching apps.",
    save: "Press ⌘S to save a website, illustration, image, typeface, color, or area snapshot locally.",
    ask: "Ask Aura to deconstruct layout grids, typographic scale, and pacing — then save as a note."
  };
  let hIdx = 0, playing = !reduced, timer = null;
  const setHero = (i) => {
    hIdx = (i + heroTabs.length) % heroTabs.length;
    const k = heroTabs[hIdx].dataset.hero;
    heroTabs.forEach((b, idx) => {
      const on = idx === hIdx;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
      const p = b.querySelector(".u-prog");
      if (p) { p.classList.remove("is-running"); void p.offsetWidth; if (on && playing) p.classList.add("is-running"); }
    });
    heroImgs.forEach((img) => img.classList.toggle("is-active", img.dataset.heroImg === k));
    if (heroCap && caps[k]) heroCap.textContent = caps[k];
  };
  const reset = () => { clearInterval(timer); if (playing) timer = setInterval(() => setHero(hIdx + 1), 4400); };
  heroTabs.forEach((b, i) => b.addEventListener("click", () => {
    playing = false;
    if (heroPause) { heroPause.textContent = "Play"; heroPause.setAttribute("aria-pressed", "true"); }
    setHero(i); reset();
  }));
  if (heroPause) heroPause.addEventListener("click", () => {
    playing = !playing;
    heroPause.textContent = playing ? "Pause" : "Play";
    heroPause.setAttribute("aria-pressed", String(!playing));
    setHero(hIdx); reset();
  });
  setHero(0); reset();

  // 4. Modes autoplay + keyboard demo
  const modeBtns = Array.from(document.querySelectorAll("[data-mode]"));
  const modeImgs = Array.from(document.querySelectorAll("[data-mode-img]"));
  let mIdx = 0, mAuto = !reduced;
  const setMode = (i) => {
    mIdx = (i + modeBtns.length) % modeBtns.length;
    const k = modeBtns[mIdx].dataset.mode;
    modeBtns.forEach((b, idx) => { const on = idx === mIdx; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", String(on)); });
    modeImgs.forEach((img) => img.classList.toggle("is-active", img.dataset.modeImg === k));
  };
  modeBtns.forEach((b, i) => b.addEventListener("click", () => { mAuto = false; setMode(i); }));
  if (!reduced) setInterval(() => { if (mAuto) setMode(mIdx + 1); }, 3800);

  const kbds = Array.from(document.querySelectorAll("#kbdDemo kbd"));
  const kbdText = document.getElementById("kbdText");
  const kLabels = ["Jump to pinned tab 1", "Jump to pinned tab 2", "Jump to pinned tab 3", "Jump to pinned tab 4", "Open Save to Library", "Open Inspect & Ask"];
  let kIdx = 0;
  if (!reduced && kbds.length) setInterval(() => {
    kIdx = (kIdx + 1) % kbds.length;
    kbds.forEach((el, i) => el.classList.toggle("is-on", i === kIdx));
    if (kbdText) kbdText.textContent = kLabels[kIdx];
  }, 1800);

  // 5. Split & Intel switchers
  const bindGroup = (tabAttr, imgAttr) => {
    const btns = Array.from(document.querySelectorAll(`[${tabAttr}]`));
    const imgs = Array.from(document.querySelectorAll(`[${imgAttr}]`));
    btns.forEach((b) => b.addEventListener("click", () => {
      const k = b.getAttribute(tabAttr);
      btns.forEach((x) => { const on = x === b; x.classList.toggle("is-active", on); x.setAttribute("aria-selected", String(on)); });
      imgs.forEach((img) => img.classList.toggle("is-active", img.getAttribute(imgAttr) === k));
    }));
  };
  bindGroup("data-split", "data-split-img");
  bindGroup("data-lib", "data-lib-img");
  bindGroup("data-intel", "data-intel-img");

  // 6. Swatch & prompt copy
  const copyMsg = document.getElementById("copyMsg");
  const copy = (txt, msg) => {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).catch(() => {});
    if (copyMsg) copyMsg.textContent = msg;
  };
  document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, `Copied ${b.dataset.copy}`)));
  const cp = document.getElementById("copyPrompt");
  const pt = document.getElementById("promptTxt");
  if (cp && pt) cp.addEventListener("click", () => {
    copy(pt.textContent.trim(), "Copied prompt");
    cp.textContent = "Copied ✓";
    setTimeout(() => { cp.textContent = "Copy prompt"; }, 1800);
  });
})();
