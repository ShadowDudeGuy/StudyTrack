// features.js = podsjetnici, rokovi, kalendar, fokus tajmer, podzadaci, ponavljanje, brzo dodavanje, rezervna kopija
// koristi stvari iz data.js, app.js i ai.js, pa se učitava zadnji
// zadaci i push podsjetnici idu na Supabase. ovdje dodatni podaci (podzadaci, fokus) idu u localStorage, kao navike

const LS = { meta: "st-meta", reminders: "st-reminders", focus: "st-focus", goals: "st-goals", sound: "st-sound" };

function lsGet(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch (err) {
    return fallback;
  }
}

function lsSet(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

// h("div", { class: "x" }, dijete1, dijete2) pravi element. uvijek textContent, nikad innerHTML
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "value") continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  if ("value" in props) el.value = props.value; // value tek nakon opcija, da select izabere pravu
  return el;
}

// ---------- datumi ----------

const pad = (n) => String(n).padStart(2, "0");

function nowStr(offsetMin = 0) { // lokalno vrijeme u obliku 2026-12-20T09:30, a taj oblik se može porediti kao tekst
  const d = new Date(Date.now() + offsetMin * 60000);
  return formatDate(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function fmtAt(at) {
  return at.replace("T", " ");
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return formatDate(d);
}

function dayDiff(dateStr) { // koliko dana do datuma: 0 = danas, negativno = kasni
  return Math.round((new Date(dateStr + "T00:00:00") - new Date(todayStr() + "T00:00:00")) / 86400000);
}

function countdownText(diff) {
  if (diff < 0) return "kasni " + -diff + (diff === -1 ? " dan" : " dana");
  if (diff === 0) return "danas";
  if (diff === 1) return "sutra";
  return "za " + diff + " dana";
}

function nextDate(dateStr, repeat) {
  const step = (s) => {
    const d = new Date(s + "T00:00:00");
    if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
    else d.setDate(d.getDate() + (repeat === "weekly" ? 7 : 1));
    return formatDate(d);
  };
  let next = step(dateStr);
  while (next <= todayStr()) next = step(next); // ako je zadatak dugo kasnio, sljedeći rok ne smije biti u prošlosti
  return next;
}

// ---------- dodatni podaci o zadatku (podzadaci, bilješka, ponavljanje) ----------

function getMeta(id) {
  return { subtasks: [], note: "", repeat: "none", ...(lsGet(LS.meta, {})[id] || {}) };
}

function setMeta(id, meta) {
  const all = lsGet(LS.meta, {});
  all[id] = meta;
  lsSet(LS.meta, all);
}

// ---------- podsjetnici ----------
// stanja: pending = čeka vrijeme, due = vrijeme je došlo (vidi se u traci), done = riješeno

function allReminders() {
  return lsGet(LS.reminders, []);
}

function myReminders() {
  return mine(allReminders());
}

function changeReminders(fn) {
  lsSet(LS.reminders, fn(allReminders()));
}

function addReminder(text, at, taskId = null) {
  changeReminders((list) => [...list, { id: newId(), userId: sessionId, taskId, text, at, state: "pending" }]);
  if (typeof syncReminderToServer === "function") {
    syncReminderToServer(text, at); // šalje na Supabase da Edge Function pošalje push i kad je tab zatvoren
  }
  refreshReminders();
}

function setReminderState(id, state, at) {
  changeReminders((list) => list.map((r) => (r.id === id ? { ...r, state, at: at || r.at } : r)));
  if (state === "pending" && at && typeof syncReminderToServer === "function") {
    const target = myReminders().find((r) => r.id === id);
    if (target) syncReminderToServer(target.text, at); // ako je odgođeno 10 min, zakaži novi server push
  }
  refreshReminders();
}

function removeReminder(id) {
  changeReminders((list) => list.filter((r) => r.id !== id));
  refreshReminders();
}

// ---------- obavijesti ----------

function notifyState() { // granted, denied, default ili unsupported
  return "Notification" in window ? Notification.permission : "unsupported";
}

function beep() { // kratak zvuk, ako je uključen
  if (localStorage.getItem(LS.sound) === "off") return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch (err) {
    // preglednik blokira zvuk dok ne klikneš nešto na stranici, nije bitno
  }
}

function showNotification(body) { // obavijest preglednika, klik na nju vraća na podsjetnike
  if (notifyState() !== "granted") return;
  const n = new Notification("StudyTrack", { body });
  n.onclick = () => {
    window.focus();
    showView("reminders");
    n.close();
  };
}

function renderNotifyBox() {
  const s = notifyState();
  $("notify-status").textContent = {
    granted: "Obavijesti su uključene (rade i u pozadini putem servera).",
    denied: "Obavijesti su blokirane. Dozvoli ih u postavkama preglednika (ikona pored adrese).",
    default: "Obavijesti još nisu uključene.",
    unsupported: "Ovaj preglednik ne podržava obavijesti.",
  }[s];
  $("notify-enable").hidden = s !== "default";
  $("notify-test").hidden = s !== "granted";
  $("notify-sound").checked = localStorage.getItem(LS.sound) !== "off";
}

function notifyDue(r) {
  toast("Podsjetnik: " + r.text);
  showNotification(r.text);
  beep();
}

function checkReminders() {
  if (!getCurrentUser()) return;
  const now = nowStr();
  const due = myReminders().filter((r) => r.state === "pending" && r.at <= now);
  if (!due.length) return;
  const ids = due.map((r) => r.id);
  changeReminders((list) => list.map((r) => (ids.includes(r.id) ? { ...r, state: "due" } : r)));
  due.slice(0, 3).forEach(notifyDue); // najviše 3 poruke odjednom, ostali su u traci
}

function refreshReminders() {
  checkReminders();
  renderBanner();
  renderReminders();
  renderBadges();
  renderGoalCard();
}

// traka ispod gornje trake: aktivni podsjetnici ostaju dok ih ne riješiš, čak i poslije osvježavanja
const banner = h("div", { id: "reminder-banner", "aria-live": "polite", hidden: true });
$("topbar").after(banner);

function renderBanner() {
  const due = myReminders().filter((r) => r.state === "due");
  banner.hidden = !due.length;
  banner.textContent = "";
  due.forEach((r) => {
    banner.append(
      h("div", { class: "banner-item" },
        h("span", {}, h("strong", {}, "Podsjetnik: "), r.text),
        h("span", { class: "item-actions" },
          h("button", { type: "button", onclick: () => setReminderState(r.id, "pending", nowStr(10)) }, "Odgodi 10 min"),
          h("button", { type: "button", onclick: () => setReminderState(r.id, "done") }, "Gotovo")
        )
      )
    );
  });
}

function renderReminders() {
  renderNotifyBox();
  const up = $("reminder-upcoming");
  const past = $("reminder-past");
  up.textContent = "";
  past.textContent = "";
  if (!$("reminder-at").value) $("reminder-at").value = nowStr(60);
  $("reminder-at").min = nowStr();

  myReminders()
    .sort((a, b) => a.at.localeCompare(b.at))
    .forEach((r) => {
      const linked = r.taskId ? cachedTasks.find((t) => String(t.id) === String(r.taskId)) : null;
      const btns = [];
      if (r.state === "due") {
        btns.push(
          makeButton("Odgodi 10 min", () => setReminderState(r.id, "pending", nowStr(10))),
          makeButton("Gotovo", () => setReminderState(r.id, "done"))
        );
      }
      btns.push(makeButton("Obriši", () => removeReminder(r.id)));
      const li = makeItem(r.text, fmtAt(r.at) + (linked ? " · zadatak: " + linked.title : ""), btns, r.state === "done");
      if (r.state === "due") li.classList.add("prio-medium");
      (r.state === "done" ? past : up).append(li);
    });
}

$("notify-enable").addEventListener("click", async () => {
  if (typeof enablePushNotifications === "function" && typeof sbClient !== "undefined") {
    await enablePushNotifications(sbClient);
  } else {
    const result = await Notification.requestPermission();
    toast(result === "granted" ? "Obavijesti uključene." : "Obavijesti nisu dozvoljene.", result === "granted" ? "" : "error");
  }
  renderNotifyBox();
});
$("notify-test").addEventListener("click", () => {
  showNotification("Ovako izgleda podsjetnik.");
  beep();
});
$("notify-sound").addEventListener("change", (e) => {
  localStorage.setItem(LS.sound, e.target.checked ? "on" : "off");
  if (e.target.checked) beep();
});

$("reminder-form").addEventListener("submit", (e) => {
  e.preventDefault();
  addReminder($("reminder-text").value.trim(), $("reminder-at").value);
  e.target.reset();
  toast("Podsjetnik dodan");
});

// ---------- rokovi ----------

function renderDeadlines() {
  const open = cachedTasks.filter((t) => !t.done && t.deadline);
  const diffOf = (t) => dayDiff(t.deadline);
  $("dl-late").textContent = open.filter((t) => diffOf(t) < 0).length;
  $("dl-today").textContent = open.filter((t) => diffOf(t) === 0).length;
  $("dl-week").textContent = open.filter((t) => diffOf(t) >= 0 && diffOf(t) <= 7).length;

  const box = $("deadline-groups");
  box.textContent = "";
  const groups = [
    ["Kasni", (d) => d < 0],
    ["Danas", (d) => d === 0],
    ["Sutra", (d) => d === 1],
    ["Ove sedmice", (d) => d >= 2 && d <= 7],
    ["Kasnije", (d) => d > 7],
  ];
  groups.forEach(([title, test]) => {
    const items = open.filter((t) => test(diffOf(t))).sort((a, b) => a.deadline.localeCompare(b.deadline));
    if (!items.length) return;
    box.append(h("h3", { class: "group-title" }, title + " (" + items.length + ")"), h("ul", { class: "list" }, items.map(deadlineItem)));
  });
}

function deadlineItem(task) {
  const diff = dayDiff(task.deadline);
  const li = makeItem(
    task.title,
    taskSubject(task) + " · " + task.deadline + " · " + countdownText(diff),
    [makeButton("Završi", () => handleToggleTask(task.id)), makeButton("Detalji", () => openDetail(task))],
    task.done
  );
  li.classList.add("prio-" + task.priority);
  if (!task.done && diff < 0) li.classList.add("overdue");
  return li;
}

// ---------- kalendar ----------

let calMonth = new Date();
calMonth.setDate(1);
let calSel = todayStr();

function renderCalendar() {
  const grid = $("cal-grid");
  grid.textContent = "";
  const y = calMonth.getFullYear();
  const m = calMonth.getMonth();
  $("cal-title").textContent = calMonth.toLocaleDateString("bs-BA", { month: "long", year: "numeric" });
  ["Pon", "Uto", "Sri", "Čet", "Pet", "Sub", "Ned"].forEach((d) => grid.append(h("div", { class: "cal-dow" }, d)));

  const offset = (new Date(y, m, 1).getDay() + 6) % 7; // sedmica počinje ponedjeljkom
  const byDay = {};
  cachedTasks
    .filter((t) => !t.done && t.deadline)
    .forEach((t) => (byDay[t.deadline] = byDay[t.deadline] || []).push(t));

  const today = todayStr();
  for (let i = 0; i < 42; i++) { // 6 redova po 7 dana
    const d = new Date(y, m, 1 - offset + i);
    const ds = formatDate(d);
    const tasks = byDay[ds] || [];
    const cls = "cal-day" + (d.getMonth() !== m ? " other" : "") + (ds === today ? " today" : "") + (ds === calSel ? " selected" : "");
    grid.append(
      h("button", {
        type: "button",
        class: cls,
        "aria-label": ds + ", zadataka: " + tasks.length,
        onclick: () => {
          calSel = ds;
          renderCalendar();
        },
      },
        h("span", { class: "cal-num" }, String(d.getDate())),
        h("span", { class: "cal-dots" }, tasks.slice(0, 4).map((t) => h("i", { class: "p-" + t.priority })), tasks.length > 4 ? "+" + (tasks.length - 4) : null)
      )
    );
  }

  $("day-title").textContent = new Date(calSel + "T00:00:00").toLocaleDateString("bs-BA", { weekday: "long", day: "numeric", month: "long" });
  const list = $("day-tasks");
  list.textContent = "";
  cachedTasks.filter((t) => t.deadline === calSel).forEach((t) => list.append(deadlineItem(t)));
}

$("cal-prev").addEventListener("click", () => {
  calMonth.setMonth(calMonth.getMonth() - 1);
  renderCalendar();
});
$("cal-next").addEventListener("click", () => {
  calMonth.setMonth(calMonth.getMonth() + 1);
  renderCalendar();
});
$("cal-today").addEventListener("click", () => {
  calMonth = new Date();
  calMonth.setDate(1);
  calSel = todayStr();
  renderCalendar();
});

// ---------- fokus tajmer (pomodoro) ----------

const MODES = { "25-5": [25, 5], "50-10": [50, 10], "15-3": [15, 3] }; // minute rada i pauze
const timer = { phase: "work", running: false, endAt: 0, remaining: 25 * 60, planned: 25 * 60, sid: newId(), logged: 0, handle: null };
// planned = trajanje trenutne faze u sekundama, sid = id sesije, logged = koliko je minuta ove sesije već upisano

function plannedSec() {
  const [work, rest] = MODES[$("focus-mode").value];
  return (timer.phase === "work" ? work : rest) * 60;
}

// računamo preko vremena završetka, a ne brojanjem sekundi, pa tajmer ostane tačan i kad je tab u pozadini
function timerLeft() {
  return timer.running ? Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000)) : timer.remaining;
}

function drawTimer() {
  const s = timerLeft();
  const text = pad(Math.floor(s / 60)) + ":" + pad(s % 60);
  $("focus-time").textContent = text;
  $("focus-phase").textContent = timer.phase === "work" ? "Rad" : "Pauza";
  $("focus-start").textContent = timer.running ? "Pauziraj" : "Pokreni";
  document.title = timer.running ? text + " · StudyTrack" : "StudyTrack";
}

// svaka potpuna minuta rada se upiše čim prođe, pa brojevi rastu dok tajmer radi, a ne tek na kraju sesije
function syncElapsed() {
  if (timer.phase !== "work") return;
  const mins = Math.floor((timer.planned - timerLeft()) / 60);
  if (mins > timer.logged) {
    logFocus(mins - timer.logged);
    timer.logged = mins;
    renderFocus();
    renderGoalCard();
  }
}

function tick() {
  syncElapsed();
  if (timerLeft() <= 0) finishPhase(true);
  else drawTimer();
}

function startPause() {
  if (timer.running) {
    syncElapsed();
    timer.remaining = timerLeft();
    timer.running = false;
    clearInterval(timer.handle);
  } else {
    timer.endAt = Date.now() + timer.remaining * 1000;
    timer.running = true;
    timer.handle = setInterval(tick, 500);
  }
  drawTimer();
}

function startPhase(phase) { // nova faza: nova sesija ako je rad
  timer.phase = phase;
  timer.remaining = timer.planned = plannedSec();
  timer.logged = 0;
  timer.sid = newId();
}

function finishPhase(completed) { // completed = true kad je vrijeme isteklo, false kad preskočiš
  syncElapsed();
  clearInterval(timer.handle);
  timer.running = false;
  if (completed) {
    const msg = timer.phase === "work" ? "Sesija je gotova. Vrijeme za pauzu." : "Pauza je gotova. Nazad na učenje.";
    toast(msg);
    showNotification(msg);
    beep();
  }
  startPhase(timer.phase === "work" ? "break" : "work");
  drawTimer();
  renderFocus();
}

function resetTimer() {
  syncElapsed(); // upiši šta je do sad odrađeno
  clearInterval(timer.handle);
  timer.running = false;
  startPhase("work");
  drawTimer();
}

function logFocus(minutes) {
  lsSet(LS.focus, [...lsGet(LS.focus, []), { id: newId(), userId: sessionId, date: todayStr(), minutes, sid: timer.sid, subject: $("focus-subject").value }]);
}

function myFocus() {
  return mine(lsGet(LS.focus, []));
}

function minutesSince(date) {
  return myFocus().filter((f) => f.date >= date).reduce((sum, f) => sum + f.minutes, 0);
}

function weekStart() { // ponedjeljak ove sedmice
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return formatDate(d);
}

function getGoal() {
  return lsGet(LS.goals, {})[sessionId] || 0;
}

function renderFocus() {
  const today = todayStr();
  const sessions = myFocus().filter((f) => f.date === today);
  $("focus-today").textContent = sessions.reduce((s, f) => s + f.minutes, 0);
  $("focus-week").textContent = minutesSince(weekStart());
  $("focus-sessions").textContent = new Set(sessions.map((f) => f.sid || f.id)).size; // jedna sesija = više upisanih minuta

  const select = $("focus-subject"); // predmet se pamti uz svaku sesiju
  const names = getSubjects().map((s) => s.name);
  if (select.dataset.sig !== names.join("|")) { // ponovo pravimo opcije samo kad se predmeti promijene, da se otvorena lista ne zatvara
    const keep = select.value;
    select.textContent = "";
    select.add(new Option("Bez predmeta", ""));
    names.forEach((name) => select.add(new Option(name, name)));
    select.value = keep;
    select.dataset.sig = names.join("|");
  }

  const goal = getGoal();
  if (document.activeElement !== $("goal-input")) $("goal-input").value = goal || "";
  const done = minutesSince(weekStart());
  $("goal-progress-text").textContent = goal ? done + " / " + goal + " min" : "Cilj nije postavljen";
  $("goal-progress-bar").style.width = (goal ? Math.min(100, (done / goal) * 100) : 0) + "%";

  const chart = $("focus-chart"); // zadnjih 7 dana
  chart.textContent = "";
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const ds = addDays(today, -i);
    days.push({ ds, mins: myFocus().filter((f) => f.date === ds).reduce((s, f) => s + f.minutes, 0) });
  }
  const max = Math.max(60, ...days.map((d) => d.mins));
  days.forEach((d) => {
    const bar = h("div", { class: "bar", title: d.ds + ": " + d.mins + " min" });
    bar.style.height = Math.round((d.mins / max) * 100) + "%";
    const name = new Date(d.ds + "T00:00:00").toLocaleDateString("bs-BA", { weekday: "short" });
    chart.append(h("div", { class: "bar-col" }, h("span", {}, d.mins ? String(d.mins) : ""), bar, h("span", {}, name)));
  });
}

function renderGoalCard() {
  const goal = getGoal();
  const done = minutesSince(weekStart());
  $("goal-text").textContent = goal ? done + " / " + goal + " min ove sedmice" : "Cilj nije postavljen (vidi Fokus).";
  $("goal-bar").style.width = (goal ? Math.min(100, (done / goal) * 100) : 0) + "%";
  const next = myReminders().filter((r) => r.state === "pending").sort((a, b) => a.at.localeCompare(b.at))[0];
  $("next-reminder").textContent = next ? "Sljedeći podsjetnik: " + fmtAt(next.at) : "Nema nadolazećih podsjetnika.";
}

// kartica u desnom panelu
$("right-panel").append(
  h("div", { class: "card" },
    h("h3", {}, "Sedmični cilj"),
    h("p", { id: "goal-text" }),
    h("div", { class: "progress" }, h("div", { id: "goal-bar" })),
    h("p", { id: "next-reminder" })
  )
);

$("focus-start").addEventListener("click", startPause);
$("focus-skip").addEventListener("click", () => finishPhase(false));
$("focus-reset").addEventListener("click", resetTimer);
$("focus-mode").addEventListener("change", resetTimer);
$("goal-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const goals = lsGet(LS.goals, {});
  goals[sessionId] = Math.max(0, Number($("goal-input").value) || 0);
  lsSet(LS.goals, goals);
  toast("Cilj spremljen");
  renderFocus();
  renderGoalCard();
});

// ---------- značke u meniju ----------

function setBadge(id, n) {
  $(id).textContent = n;
  $(id).hidden = !n;
}

function renderBadges() {
  const today = todayStr();
  setBadge("nav-overdue", cachedTasks.filter((t) => !t.done && t.deadline && t.deadline < today).length);
  setBadge("nav-due", myReminders().filter((r) => r.state === "due").length);
}

// ---------- detalji zadatka: podzadaci, bilješka, podsjetnik, ponavljanje ----------

let detailTask = null;

function openDetail(task) {
  detailTask = task;
  renderDetail();
  $("detail-dialog").showModal();
}

function updMeta(fn) { // uvijek čitamo svježe stanje, da jedna izmjena ne pregazi drugu
  const meta = getMeta(detailTask.id);
  fn(meta);
  setMeta(detailTask.id, meta);
  renderDetail();
  renderTasks(); // iznova nacrta listu, a omotač ponovo doda oznake
}

function renderDetail() {
  const task = detailTask;
  const meta = getMeta(task.id);
  const diff = task.deadline ? dayDiff(task.deadline) : null;
  const body = $("detail-body");
  body.textContent = "";
  body.append(
    h("h3", {}, task.title),
    h("p", { class: "muted" }, taskSubject(task) + " · " + (task.deadline ? task.deadline + " (" + countdownText(diff) + ")" : "bez roka") + " · " + PRIORITY[task.priority]),
    detailSubtasks(meta),
    detailNote(meta),
    detailReminders(task),
    detailRepeat(meta),
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => $("detail-dialog").close() }, "Zatvori"))
  );
}

function detailSubtasks(meta) {
  const done = meta.subtasks.filter((s) => s.done).length;
  const input = h("input", { type: "text", id: "sub-input", placeholder: "Novi podzadatak", autocomplete: "off" });
  const add = () => {
    const text = input.value.trim();
    if (!text) return;
    updMeta((m) => m.subtasks.push({ id: newId(), text: text.slice(0, 100), done: false }));
    $("sub-input").focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      add();
    }
  });
  return h("div", { class: "detail-sec" },
    h("h3", {}, "Podzadaci" + (meta.subtasks.length ? " (" + done + "/" + meta.subtasks.length + ")" : "")),
    h("ul", { class: "subtasks" },
      meta.subtasks.map((s) =>
        h("li", { class: "subtask" + (s.done ? " done" : "") },
          h("input", {
            type: "checkbox",
            checked: s.done,
            "aria-label": s.text,
            onchange: (e) => updMeta((m) => (m.subtasks.find((x) => x.id === s.id).done = e.target.checked)),
          }),
          h("span", {}, s.text),
          h("button", { type: "button", class: "icon-btn", "aria-label": "Ukloni podzadatak", onclick: () => updMeta((m) => (m.subtasks = m.subtasks.filter((x) => x.id !== s.id))) }, "×")
        )
      )
    ),
    h("div", { class: "row" }, input, h("button", { type: "button", class: "btn", onclick: add }, "Dodaj"))
  );
}

function detailNote(meta) {
  const ta = h("textarea", { rows: 3, placeholder: "Bilješka (poglavlja, linkovi...)", value: meta.note });
  ta.addEventListener("blur", () => { // spremamo kad napustiš polje, bez ponovnog crtanja
    const m = getMeta(detailTask.id);
    m.note = ta.value.trim().slice(0, 1000);
    setMeta(detailTask.id, m);
  });
  return h("div", { class: "detail-sec" }, h("h3", {}, "Bilješka"), ta);
}

function detailReminders(task) {
  const now = nowStr();
  const linked = myReminders().filter((r) => String(r.taskId) === String(task.id) && r.state !== "done");
  const set = (at) => {
    addReminder(task.title, at, task.id);
    renderDetail();
    renderTasks();
  };
  const presets = [];
  if (task.deadline) {
    [["Dan prije roka, 09:00", addDays(task.deadline, -1) + "T09:00"], ["Na dan roka, 09:00", task.deadline + "T09:00"]]
      .filter(([, at]) => at > now)
      .forEach(([label, at]) => presets.push(h("button", { type: "button", class: "btn", onclick: () => set(at) }, label)));
  }
  presets.push(h("button", { type: "button", class: "btn", onclick: () => set(nowStr(60)) }, "Za 1 sat"));

  const custom = h("input", { type: "datetime-local", min: now, value: nowStr(60) });
  return h("div", { class: "detail-sec" },
    h("h3", {}, "Podsjetnik"),
    linked.length
      ? h("ul", { class: "list" },
          linked.map((r) =>
            makeItem(fmtAt(r.at), r.state === "due" ? "aktivan" : "čeka", [
              makeButton("Ukloni", () => {
                removeReminder(r.id);
                renderDetail();
                renderTasks();
              }),
            ], false)
          )
        )
      : null,
    h("div", { class: "row" }, presets),
    h("div", { class: "row" }, custom, h("button", { type: "button", class: "btn", onclick: () => custom.value && set(custom.value) }, "Postavi"))
  );
}

function detailRepeat(meta) {
  const select = h("select", { onchange: (e) => updMeta((m) => (m.repeat = e.target.value)), value: meta.repeat },
    h("option", { value: "none" }, "Ne ponavlja se"),
    h("option", { value: "daily" }, "Svaki dan"),
    h("option", { value: "weekly" }, "Svaku sedmicu"),
    h("option", { value: "monthly" }, "Svaki mjesec")
  );
  return h("div", { class: "detail-sec" },
    h("h3", {}, "Ponavljanje"),
    select,
    h("p", { class: "muted" }, "Kad završiš zadatak, automatski se pravi sljedeći s novim rokom.")
  );
}

// dugme Detalji u svakom zadatku u listi
function decorateTasks() {
  document.querySelectorAll("#task-list li[data-id]").forEach((li) => {
    const task = cachedTasks.find((t) => String(t.id) === li.dataset.id);
    if (task) li.querySelector(".item-actions").prepend(makeButton("Detalji", () => openDetail(task)));
  });
}

// kad se zadatak koji se ponavlja završi, pravi se sljedeći
async function spawnRepeat(task) {
  const meta = getMeta(task.id);
  if (meta.repeat === "none" || !task.deadline) return;
  const next = nextDate(task.deadline, meta.repeat);
  const sub = getSubjects().find((s) => sameName(s.name, taskSubject(task)));
  try {
    const row = await addTask(task.title, sub ? sub.id : 0, next, task.priority);
    setMeta(row.id, { ...meta, subtasks: meta.subtasks.map((s) => ({ ...s, done: false })) });
    setMeta(task.id, { ...meta, repeat: "none" }); // staro više ne ponavlja, da ne nastanu dvostruki
    toast("Sljedeće ponavljanje: " + next);
    await update();
  } catch (err) {
    toast("Ne mogu napraviti sljedeći zadatak.", "error");
  }
}

$("detail-dialog").addEventListener("close", () => renderTasks());

// ---------- brzo dodavanje: "Zadaća iz fizike sutra #Fizika !visok" ----------

const WEEKDAYS = { pon: 1, uto: 2, sri: 3, čet: 4, cet: 4, pet: 5, sub: 6, ned: 0 };

function parseQuick(raw) {
  let text = " " + raw.trim() + " ";
  let priority = "medium";
  let deadline = todayStr();
  let subj = null;
  const take = (re, fn) => {
    const m = text.match(re);
    if (m) {
      text = text.replace(re, " ");
      fn(m);
    }
  };
  take(/\s!!(?=\s)/, () => (priority = "high"));
  take(/\s!(visok|srednji|nizak)(?=\s)/i, (m) => (priority = { visok: "high", srednji: "medium", nizak: "low" }[m[1].toLowerCase()]));
  take(/\s#(\S+)(?=\s)/, (m) => {
    const tok = m[1].toLowerCase();
    subj = getSubjects().find((s) => s.name.toLowerCase().replace(/\s+/g, "").startsWith(tok)) || null;
  });
  take(/\s(\d{1,2})\.(\d{1,2})\.(\d{4})?(?=\s)/, (m) => {
    const now = new Date();
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    let ds = year + "-" + pad(m[2]) + "-" + pad(m[1]);
    if (!m[3] && ds < todayStr()) ds = ++year + "-" + pad(m[2]) + "-" + pad(m[1]); // datum bez godine koji je prošao znači iduću godinu
    if (!isNaN(new Date(ds + "T00:00:00"))) deadline = ds;
  });
  take(/\sprekosutra(?=\s)/i, () => (deadline = addDays(todayStr(), 2)));
  take(/\ssutra(?=\s)/i, () => (deadline = addDays(todayStr(), 1)));
  take(/\sdanas(?=\s)/i, () => (deadline = todayStr()));
  take(/\sza (\d+) dan(?:a)?(?=\s)/i, (m) => (deadline = addDays(todayStr(), Number(m[1]))));
  take(/\s(ponedjeljak|pon|utorak|uto|srijeda|sri|četvrtak|cetvrtak|čet|cet|petak|pet|subota|sub|nedjelja|ned)(?=\s)/i, (m) => {
    const target = WEEKDAYS[m[1].toLowerCase().slice(0, 3)];
    deadline = addDays(todayStr(), ((target - new Date().getDay() + 7) % 7) || 7); // sljedeći takav dan, nikad danas
  });
  return { title: text.trim().replace(/\s+/g, " ").slice(0, 100), deadline, priority, subject: subj };
}

$("quick-input").addEventListener("input", (e) => {
  const p = parseQuick(e.target.value);
  $("quick-preview").textContent = p.title
    ? p.title + " · " + (p.subject ? p.subject.name : "Opšte") + " · " + p.deadline + " (" + countdownText(dayDiff(p.deadline)) + ") · " + PRIORITY[p.priority]
    : "";
});

$("quick-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const p = parseQuick($("quick-input").value);
  if (!p.title) return;
  try {
    await addTask(p.title, p.subject ? p.subject.id : 0, p.deadline, p.priority);
  } catch (err) {
    return toast("Greška pri dodavanju. Pokušaj ponovo.", "error");
  }
  e.target.reset();
  $("quick-preview").textContent = "";
  toast("Zadatak dodan");
  await update();
});

// ---------- prečice na tastaturi ----------

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !getCurrentUser()) return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || document.querySelector("dialog[open]")) return;
  const go = { d: "deadlines", r: "reminders", f: "focus", s: "stats", h: "habits" }[e.key];
  if (go) return showView(go);
  if (e.key === "/") {
    e.preventDefault();
    $("search-input").focus();
  } else if (e.key === "n") {
    e.preventDefault();
    showView("tasks");
    $("quick-input").focus();
  } else if (e.key === "?") {
    toast("Prečice: / pretraga, n novi zadatak, d rokovi, r podsjetnici, f fokus, h navike, s statistika");
  }
});

// ---------- rezervna kopija ----------

function exportData() {
  const ids = cachedTasks.map((t) => String(t.id));
  const data = {
    app: "studytrack",
    version: 1,
    exported: new Date().toISOString(),
    subjects: getSubjects().map((s) => ({ name: s.name })),
    habits: getHabits().map((x) => ({ name: x.name, dates: x.dates })),
    tasks: cachedTasks.map((t) => ({ id: t.id, title: t.title, subject: taskSubject(t), deadline: t.deadline, priority: t.priority, done: t.done })),
    meta: Object.fromEntries(Object.entries(lsGet(LS.meta, {})).filter(([id]) => ids.includes(id))),
    reminders: myReminders(),
    focus: myFocus(),
  };
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })), download: "studytrack-" + todayStr() + ".json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// uvoz samo dodaje, ništa ne briše i ne duplira ono što već postoji
async function importData(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    return toast("Fajl nije ispravan JSON.", "error");
  }
  if (!data || data.app !== "studytrack") return toast("Ovo nije StudyTrack kopija.", "error");

  const str = (v, max = 100) => String(v ?? "").slice(0, max);
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  let added = 0;
  try {
    (data.subjects || []).forEach((s) => addSubject(str(s.name)));
    (data.habits || []).forEach((x) => {
      if (!str(x.name).trim()) return;
      let own = getHabits().find((y) => sameName(y.name, str(x.name)));
      if (!own) {
        addHabit(str(x.name));
        own = getHabits().find((y) => sameName(y.name, str(x.name)));
      }
      own.dates = [...new Set([...own.dates, ...(x.dates || []).filter(isDate)])];
    });
    saveData();

    const idMap = {}; // stari id zadatka -> novi id, da podzadaci i podsjetnici ostanu vezani za pravi zadatak
    const existing = await getTasks();
    for (const t of data.tasks || []) {
      const title = str(t.title);
      if (!title.trim()) continue;
      const found = existing.find((e) => e.title === title && e.deadline === t.deadline && e.subject === str(t.subject, 50));
      if (found) {
        idMap[t.id] = found.id;
        continue;
      }
      const sub = getSubjects().find((s) => sameName(s.name, str(t.subject || "Opšte")));
      const row = await addTask(title, sub ? sub.id : 0, isDate(t.deadline) ? t.deadline : todayStr(), ["low", "medium", "high"].includes(t.priority) ? t.priority : "medium");
      if (t.done) await toggleTask(row.id);
      idMap[t.id] = row.id;
      added++;
    }

    const meta = lsGet(LS.meta, {});
    Object.entries(data.meta || {}).forEach(([oldId, m]) => {
      if (idMap[oldId] && !meta[idMap[oldId]]) meta[idMap[oldId]] = { subtasks: [], note: "", repeat: "none", ...m };
    });
    lsSet(LS.meta, meta);

    const haveR = allReminders().map((r) => r.id);
    (data.reminders || []).forEach((r) => {
      if (haveR.includes(r.id) || !r.text || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(r.at)) return;
      changeReminders((list) => [...list, { id: r.id, userId: sessionId, taskId: idMap[r.taskId] || null, text: str(r.text), at: r.at, state: r.state === "done" ? "done" : "pending" }]);
    });
    const haveF = lsGet(LS.focus, []).map((f) => f.id);
    (data.focus || []).forEach((f) => {
      if (haveF.includes(f.id) || !isDate(f.date) || !(f.minutes > 0)) return;
      lsSet(LS.focus, [...lsGet(LS.focus, []), { id: f.id, userId: sessionId, date: f.date, minutes: Number(f.minutes), sid: f.sid || f.id, subject: str(f.subject, 50) }]);
    });
  } catch (err) {
    toast("Uvoz nije završen do kraja.", "error");
  }
  toast("Uvoz gotov. Novih zadataka: " + added);
  await update();
}

$("export-btn").addEventListener("click", exportData);
$("import-file").addEventListener("change", (e) => {
  if (e.target.files[0]) importData(e.target.files[0]);
  e.target.value = ""; // da se isti fajl može izabrati ponovo
});

// ---------- povezivanje s ostatkom aplikacije ----------

function renderFeatures() {
  if (!getCurrentUser()) return;
  refreshReminders();
  renderDeadlines();
  renderCalendar();
  renderFocus();
}

// omotamo funkcije iz app.js, isto kao što ai.js radi s update()
const featDrawTasksUI = drawTasksUI;
drawTasksUI = function () {
  featDrawTasksUI();
  renderFeatures();
};

const featRenderTasks = renderTasks;
renderTasks = function (list) {
  featRenderTasks(list);
  decorateTasks();
};

const featToggleTask = handleToggleTask;
handleToggleTask = async function (id) {
  const task = cachedTasks.find((t) => t.id === id);
  const wasDone = task ? task.done : true;
  await featToggleTask(id);
  if (task && !wasDone && task.done) await spawnRepeat(task); // ako je server odbio, app.js je vratio stanje pa se ovo ne desi
};

setInterval(() => getCurrentUser() && refreshReminders(), 20000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && getCurrentUser()) refreshReminders();
});

drawTimer();
if (getCurrentUser()) renderFeatures();
