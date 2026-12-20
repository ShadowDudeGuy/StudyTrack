// app.js = sve što korisnik vidi i klikne
// tok je uvijek isti: klik, promijeni podatke, update(), sve se nacrta ispočetka

const $ = (id) => document.getElementById(id); // skraćenica, $("task-list") nađe element s tim id-em

const PRIORITY = { low: "Nizak", medium: "Srednji", high: "Visok" };
const TIPS = [
  "Podijeli veliki zadatak na manje dijelove.",
  "Uči u blokovima od 25 minuta, pa pauza 5.",
  "Najteži predmet uči kad si najodmorniji.",
  "Navika se gradi malim koracima, svaki dan.",
  "Prvo uradi ono što ima najbliži rok.",
];

// šta je trenutno otvoreno i filtrirano
let currentView = "dashboard";
let taskFilter = "all";
let subjectFilter = "all"; // naziv predmeta ili "all"
let searchQuery = "";
let editingTask = null; // zadatak koji se trenutno uređuje
let cachedTasks = []; // lokalna kopija zadataka da ekran reaguje odmah bez čekanja servera

// ---------- pomoćne funkcije ----------

function formatDate(d) {
  return d.toLocaleDateString("sv-SE"); // švedski format daje 2026-12-20, a taj oblik se lako sortira i poredi
}

function todayStr() {
  return formatDate(new Date());
}

function currentStreak(dates) { // koliko dana zaredom do danas
  const d = new Date();
  if (!dates.includes(formatDate(d))) d.setDate(d.getDate() - 1); // danas još nije urađeno, pa kreni od jučer da niz ne padne na 0
  let count = 0;
  while (dates.includes(formatDate(d))) { // idi dan po dan unazad dok je označeno
    count++;
    d.setDate(d.getDate() - 1);
  }
  return count;
}

function longestStreak(dates) { // najduži niz ikad
  const sorted = [...dates].sort(); // [...dates] je kopija da ne pokvarim original
  let best = 0;
  let cur = 0;
  for (let i = 0; i < sorted.length; i++) {
    const diff = i > 0 ? (new Date(sorted[i]) - new Date(sorted[i - 1])) / 86400000 : 0; // razlika u danima. 86400000 ms = 1 dan, a "uslov ? a : b" je kraći if/else
    cur = diff === 1 ? cur + 1 : 1; // tačno 1 dan razlike = niz ide dalje, inače kreće ispočetka
    if (cur > best) best = cur;
  }
  return best;
}

function bestStreak() {
  return getHabits().reduce((max, h) => Math.max(max, longestStreak(h.dates)), 0); // reduce prolazi kroz listu i čuva najveći broj
}

function subjectName(id) {
  const s = getSubjects().find((s) => s.id === id);
  return s ? s.name : "—";
}

// zadaci iz Supabasea čuvaju naziv predmeta u polju "subject", a stari imaju subjectId
function taskSubject(task) {
  return task.subject || subjectName(task.subjectId);
}

// mala poruka dole na sredini, nestane sama poslije 3 sekunde
function toast(msg, type) {
  let box = $("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    box.setAttribute("aria-live", "polite"); // čitači ekrana najave poruku
    document.body.append(box);
  }
  const el = document.createElement("div");
  el.className = "toast" + (type ? " toast-" + type : "");
  el.textContent = msg;
  box.append(el);
  setTimeout(() => el.remove(), 3000);
}

function makeButton(text, onClick, cls) { // pravi dugme, da ne pišem isto svaki put
  const btn = document.createElement("button");
  btn.textContent = text;
  btn.addEventListener("click", onClick); // kad se klikne, pokreni onClick
  if (cls) btn.className = cls;
  return btn;
}

function makeItem(title, meta, buttons, done) { // pravi jedan red u listi
  const li = document.createElement("li");
  if (done) li.classList.add("done");

  const main = document.createElement("div");
  main.className = "item-main";
  const t = document.createElement("span");
  t.className = "item-title";
  t.textContent = title; // textContent a ne innerHTML, da niko ne ubaci kod kroz naziv zadatka
  const m = document.createElement("span");
  m.className = "item-meta";
  m.textContent = meta;
  main.append(t, m);

  const actions = document.createElement("div");
  actions.className = "item-actions";
  actions.append(...buttons); // ... raspakuje listu dugmadi u pojedinačne

  li.append(main, actions);
  return li;
}

// ---------- prijava i prikaz ekrana ----------

function showError(msg) {
  const el = $("auth-error");
  el.textContent = msg;
  el.hidden = !msg; // prazna poruka = sakrij
}

function setAuthTab(login) {
  $("tab-login").classList.toggle("active", login); // toggle(klasa, uslov): doda klasu ako je uslov tačan, a skine ako nije
  $("tab-register").classList.toggle("active", !login);
  $("login-form").hidden = !login;
  $("register-form").hidden = login;
  showError("");
}

function showAuth() {
  $("app-view").hidden = true;
  $("auth-view").hidden = false;
  $("login-form").reset();
  $("register-form").reset();
  setAuthTab(true);
}

async function showApp() { // zove se nakon prijave
  $("auth-view").hidden = true;
  $("app-view").hidden = false;
  $("tip-text").textContent = TIPS[Math.floor(Math.random() * TIPS.length)]; // nasumičan savjet
  taskFilter = "all";
  subjectFilter = "all";
  searchQuery = "";
  $("search-input").value = "";
  document.querySelectorAll(".filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.filter === "all"); // dataset čita data-nešto atribute iz HTML-a
  });
  showView("dashboard");
  await update();
}

function showView(name) { // pokaže jedan ekran a sakrije ostale
  currentView = name;
  document.querySelectorAll(".view").forEach((v) => {
    v.hidden = v.id !== "view-" + name; // ids su view-tasks, view-habits...
  });
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === name);
  });
  $("sidebar").classList.remove("open"); // zatvori meni na mobitelu
  if (name === "settings") { // u postavkama upiši trenutne podatke u polja
    const user = getCurrentUser();
    if (user) {
      $("settings-username").value = user.username;
      $("settings-email").value = user.email;
    }
  }
}

// ---------- optimistično označavanje zadatka (odmah na ekranu, server u pozadini) ----------

async function handleToggleTask(id) {
  const task = cachedTasks.find((t) => t.id === id);
  if (!task) return;

  const oldDone = task.done;
  task.done = !oldDone; // odmah mijenjamo stanje u memoriji
  if (task.done) toast("Zadatak završen");
  drawTasksUI(); // odmah crtamo bez čekanja mreže

  try {
    await toggleTask(id); // šaljemo promjenu na server u pozadini
    cachedTasks = await getTasks(); // tiho uskladimo s bazom
    drawTasksUI();
  } catch (err) {
    task.done = oldDone; // ako server padne, vraćamo staro stanje
    drawTasksUI();
    toast("Greška pri spremanju. Pokušaj ponovo.", "error");
  }
}

function drawTasksUI() {
  renderDashboard(cachedTasks);
  renderTasks(cachedTasks);
  renderStats(cachedTasks);
  renderRight(cachedTasks);
}

// ---------- crtanje: svaka funkcija prvo dohvati podatke, pa tek onda obriše staru listu i nacrta novu ----------
// (tako se zadaci ne dupliraju kad se update() pozove dva puta brzo)

function renderUser() {
  const user = getCurrentUser();
  if (!user) return;
  $("user-name").textContent = user.username;
  $("user-avatar").textContent = user.username.charAt(0).toUpperCase();
  const h = new Date().getHours();
  const hello = h < 12 ? "Dobro jutro" : h < 18 ? "Dobar dan" : "Dobro veče"; // dva "? :" jedan u drugom: prije 12 jutro, prije 18 dan, inače veče
  $("greeting").textContent = hello + ", " + user.username + "!";
}

function renderSubjects() {
  const subs = getSubjects();

  const list = $("subject-list"); // lista u sidebaru
  list.innerHTML = "";
  subs.forEach((s) => {
    const li = document.createElement("li");
    li.append(
      makeButton(s.name, async () => { // klik na predmet = filtriraj zadatke po njemu
        subjectFilter = s.name;
        showView("tasks");
        drawTasksUI();
      }, "subject-link"),
      makeButton("×", async () => {
        if (!confirm("Obrisati predmet i sve njegove zadatke?")) return;
        await deleteSubject(s.id);
        if (subjectFilter === s.name) subjectFilter = "all";
        toast("Predmet obrisan");
        await update();
      }, "icon-btn")
    );
    list.append(li);
  });

  const select = $("task-subject"); // padajuća lista u formi za zadatak
  select.innerHTML = "";
  if (!subs.length) { // nema predmeta pa isključena prazna opcija, a forma (required) ne dozvoli slanje
    const o = new Option("Prvo dodaj predmet", "");
    o.disabled = true;
    o.selected = true;
    select.add(o);
  }
  subs.forEach((s) => select.add(new Option(s.name, s.id)));

  const filter = $("task-subject-filter"); // padajuća lista za filter
  filter.innerHTML = "";
  filter.add(new Option("Svi predmeti", "all"));
  subs.forEach((s) => filter.add(new Option(s.name, s.name)));
  filter.value = subjectFilter;
}

function renderDashboard(allTasks = cachedTasks) {
  const today = todayStr();
  const allHabits = getHabits();
  const open = allTasks.filter((t) => !t.done);

  $("sum-open").textContent = open.length;
  $("sum-today").textContent = open.filter((t) => t.deadline === today).length;
  $("sum-habits").textContent =
    allHabits.filter((h) => h.dates.includes(today)).length + " / " + allHabits.length;
  $("sum-streak").textContent = bestStreak();

  const upcoming = $("upcoming-list"); // 5 najbližih rokova
  upcoming.innerHTML = "";
  [...open]
    .sort((a, b) => (a.deadline || "").localeCompare(b.deadline || "")) // datumi su tekst oblika 2026-12-20, pa abecedni red = redoslijed datuma
    .slice(0, 5)
    .forEach((task) => {
      const li = makeItem(
        task.title,
        taskSubject(task) + " · " + (task.deadline || "bez roka"),
        [makeButton("Završi", () => handleToggleTask(task.id))],
        false
      );
      li.classList.add("prio-" + task.priority); // boja trake po prioritetu
      if (task.deadline && task.deadline < today) li.classList.add("overdue");
      upcoming.append(li);
    });

  const todayHabits = $("today-habits");
  todayHabits.innerHTML = "";
  allHabits.forEach((h) => todayHabits.append(habitItem(h, false)));
}

function renderTasks(allTasks = cachedTasks) {
  const list = $("task-list");
  const today = todayStr();
  const q = searchQuery.toLowerCase();

  list.innerHTML = "";
  allTasks
    .filter((t) => taskFilter === "all" || (taskFilter === "done") === t.done) // za "done" prolaze samo završeni, a za "open" samo nezavršeni
    .filter((t) => subjectFilter === "all" || taskSubject(t) === subjectFilter)
    .filter((t) => t.title.toLowerCase().includes(q)) // pretraga iz gornje trake
    .sort((a, b) => (a.deadline || "").localeCompare(b.deadline || ""))
    .forEach((task) => {
      const li = makeItem(
        task.title,
        taskSubject(task) + " · " + (task.deadline || "bez roka") + " · " + PRIORITY[task.priority],
        [
          makeButton(task.done ? "Vrati" : "Završi", () => handleToggleTask(task.id)),
          makeButton("Uredi", () => openEdit(task)),
          makeButton("Obriši", async () => {
            const backup = cachedTasks;
            cachedTasks = cachedTasks.filter((t) => t.id !== task.id); // odmah skloni s ekrana
            drawTasksUI();
            try {
              await deleteTask(task.id);
              toast("Zadatak obrisan");
              await update();
            } catch (err) {
              cachedTasks = backup; // server nije obrisao, vrati zadatak
              drawTasksUI();
              toast("Greška pri brisanju. Pokušaj ponovo.", "error");
            }
          }),
        ],
        task.done
      );
      li.classList.add("prio-" + task.priority);
      li.dataset.id = task.id; // features.js po ovome nađe zadatak i dodaje oznake
      if (!task.done && task.deadline && task.deadline < today) li.classList.add("overdue");
      list.append(li);
    });
}

function redrawHabits() { // navike su u localStorage pa nema čekanja, crtamo sve što ih prikazuje
  renderDashboard();
  renderHabits();
  renderStats();
  renderRight();
}

function habitItem(habit, withWeek) { // withWeek = true na stranici navika (s kvadratićima), false na početnoj
  const today = todayStr();
  const doneToday = habit.dates.includes(today);
  const buttons = [
    makeButton(doneToday ? "Poništi" : "Danas", () => {
      toggleHabitDate(habit.id, today);
      redrawHabits();
    }),
  ];
  if (withWeek) {
    buttons.push(
      makeButton("Obriši", () => {
        if (!confirm("Obrisati naviku?")) return;
        deleteHabit(habit.id);
        toast("Navika obrisana");
        redrawHabits();
      })
    );
  }
  const li = makeItem(habit.name, "Niz: " + currentStreak(habit.dates) + " dana", buttons, doneToday);

  if (withWeek) {
    const week = document.createElement("div");
    week.className = "week";
    for (let i = 6; i >= 0; i--) { // zadnjih 7 dana: i je koliko dana unazad (6 = prije 6 dana, 0 = danas)
      const d = new Date();
      d.setDate(d.getDate() - i);
      const ds = formatDate(d);
      const dot = makeButton("", () => {
        toggleHabitDate(habit.id, ds);
        redrawHabits();
      }, "dot");
      if (habit.dates.includes(ds)) dot.classList.add("on");
      dot.title = ds;
      dot.setAttribute("aria-label", habit.name + ", " + ds);
      week.append(dot);
    }
    li.insertBefore(week, li.querySelector(".item-actions")); // kvadratići idu prije dugmadi
  }
  return li;
}

function renderHabits() {
  const list = $("habit-list");
  list.innerHTML = "";
  const q = searchQuery.toLowerCase();
  getHabits()
    .filter((h) => h.name.toLowerCase().includes(q))
    .forEach((h) => list.append(habitItem(h, true)));
}

function renderStats(allTasks = cachedTasks) {
  const allHabits = getHabits();
  const done = allTasks.filter((t) => t.done).length;

  $("stat-done").textContent = done;
  $("stat-total").textContent = allTasks.length;
  $("stat-streak").textContent = bestStreak();
  $("stat-percent").textContent = (allTasks.length ? Math.round((done / allTasks.length) * 100) : 0) + "%"; // provjera da ne dijelimo s nulom

  const box = $("habit-heatmap"); // heatmap: 84 dana unazad
  box.innerHTML = "";
  for (let i = 83; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const ds = formatDate(d);
    const count = allHabits.filter((h) => h.dates.includes(ds)).length; // koliko je navika urađeno taj dan
    const level = allHabits.length ? Math.ceil((count / allHabits.length) * 4) : 0; // nivo boje od 0 do 4, ceil zaokružuje gore
    const cell = document.createElement("div");
    cell.className = "cell l" + level; // npr. "cell l3"
    cell.title = ds + ": " + count + " / " + allHabits.length;
    box.append(cell);
  }

  const list = $("subject-stats"); // završeni zadaci po predmetu
  list.innerHTML = "";
  getSubjects().forEach((s) => {
    const own = allTasks.filter((t) => taskSubject(t) === s.name);
    const d = own.filter((t) => t.done).length;
    list.append(makeItem(s.name, d + " / " + own.length + " završeno", [], false));
  });
}

function renderRight(allTasks = cachedTasks) {
  const today = todayStr();
  $("today-date").textContent = new Date().toLocaleDateString("bs-BA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const openCount = allTasks.filter((t) => !t.done).length;
  const habitsLeft = getHabits().filter((h) => !h.dates.includes(today)).length;
  $("today-summary").textContent =
    "Otvorenih zadataka: " + openCount + ". Navika za danas: " + habitsLeft + ".";
}

async function update() { // osvježava sve, zovemo poslije svake promjene
  const list = $("task-list");
  if (!cachedTasks.length) list.classList.add("loading");
  try {
    renderUser();
    renderSubjects();
    renderHabits();
    cachedTasks = await getTasks();
    drawTasksUI();
  } catch (err) {
    toast("Ne mogu dohvatiti podatke. Provjeri internet.", "error");
  } finally {
    list.classList.remove("loading");
  }
}

// ---------- uređivanje zadatka ----------

function openEdit(task) {
  editingTask = task;
  $("edit-title").value = task.title;
  $("edit-deadline").value = task.deadline || "";
  $("edit-priority").value = task.priority;
  const select = $("edit-subject");
  select.innerHTML = "";
  getSubjects().forEach((s) => select.add(new Option(s.name, s.id)));
  const current = getSubjects().find((s) => s.name === taskSubject(task));
  if (current) select.value = current.id; // unaprijed izaberi trenutni predmet
  $("edit-dialog").showModal(); // showModal otvara prozorčić preko stranice
}

$("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const picked = $("edit-subject").selectedOptions[0];
  try {
    await updateTask(
      editingTask.id,
      $("edit-title").value.trim(),
      picked ? picked.text : taskSubject(editingTask), // ako nema predmeta, ostaje stari
      $("edit-deadline").value,
      $("edit-priority").value
    );
  } catch (err) {
    return toast("Greška pri izmjeni. Pokušaj ponovo.", "error"); // dialog ostaje otvoren da se unos ne izgubi
  }
  $("edit-dialog").close();
  toast("Zadatak izmijenjen");
  await update();
});

$("edit-cancel").addEventListener("click", () => $("edit-dialog").close());

// ---------- događaji: šta se desi kad korisnik klikne ----------

$("tab-login").addEventListener("click", () => setAuthTab(true));
$("tab-register").addEventListener("click", () => setAuthTab(false));

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await loginUser(
    $("login-username").value,
    $("login-email").value,
    $("login-password").value
  );
  if (!r.ok) return showError(r.error);
  await showApp();
});


$("register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await registerUser(
    $("register-username").value,
    $("register-email").value,
    $("register-password").value
  );
  if (!r.ok) return showError(r.error);
  await showApp();
});

$("logout-btn").addEventListener("click", async () => {
  await logoutUser();
  cachedTasks = [];
  showAuth();
});

$("menu-toggle").addEventListener("click", () => {
  $("sidebar").classList.toggle("open");
});

document.addEventListener("click", (e) => { // jedan slušač za sva dugmad s data-view umjesto po jedan za svako
  const btn = e.target.closest("[data-view]"); // closest traži najbliži element s tim atributom, pa radi i kad klikneš na tekst unutar dugmeta
  if (btn && !btn.disabled) showView(btn.dataset.view);
});

$("search-input").addEventListener("input", (e) => { // radi dok kucaš, sad bez čekanja servera
  searchQuery = e.target.value;
  if (searchQuery && currentView !== "tasks" && currentView !== "habits") showView("tasks");
  renderTasks();
  renderHabits();
});

document.querySelectorAll(".filter-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    taskFilter = btn.dataset.filter;
    document.querySelectorAll(".filter-btn").forEach((b) => b.classList.toggle("active", b === btn)); // aktivan samo kliknuti
    renderTasks();
  });
});

$("task-subject-filter").addEventListener("change", (e) => {
  subjectFilter = e.target.value;
  renderTasks();
});

$("subject-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  addSubject($("subject-name").value);
  e.target.reset(); // e.target je forma koja je poslana, reset prazni polja
  await update();
});

$("task-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await addTask(
      $("task-title").value.trim(),
      Number($("task-subject").value), // iz polja dolazi tekst, pa ga pretvaramo u broj
      $("task-deadline").value,
      $("task-priority").value
    );
  } catch (err) {
    return toast("Greška pri dodavanju. Pokušaj ponovo.", "error"); // forma ostaje popunjena
  }
  e.target.reset();
  toast("Zadatak dodan");
  await update();
});

$("habit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("habit-name").value.trim();
  if (!name) return; // required dozvoljava razmake, pa provjeravamo i ovdje
  addHabit(name);
  e.target.reset();
  toast("Navika dodana");
  await update();
});

$("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await updateProfile($("settings-username").value, $("settings-email").value);
  if (!r.ok) return toast(r.error, "error");
  await update();
  toast("Spremljeno");
});

$("password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await changePassword($("old-password").value, $("new-password").value);
  if (!r.ok) return toast(r.error, "error");
  e.target.reset();
  toast("Lozinka je promijenjena");
});

$("delete-account-btn").addEventListener("click", async () => {
  if (!confirm("Sigurno želiš obrisati račun? Ovo se ne može vratiti.")) return;
  await deleteAccount();
  cachedTasks = [];
  showAuth();
});

// svaka neuhvaćena greška (npr. server ne odgovara) postaje poruka umjesto tihog kvara
window.addEventListener("unhandledrejection", (e) => {
  toast("Greška: " + (e.reason && e.reason.message ? e.reason.message : "pokušaj ponovo"), "error");
});


// ---------- pokretanje ----------
// ako je neko već ulogovan odmah otvori aplikaciju, inače prijava
sbClient.auth.onAuthStateChange(async (event, session) => {
  if (event === "SIGNED_IN" && session?.user) {
    currentUser = mapAuthUser(session.user);
    sessionId = currentUser.id;
    // Očisti #access_token iz URL-a nakon potvrde emaila
    if (window.location.hash.includes("access_token")) {
      history.replaceState(null, "", window.location.pathname);
    }
    await showApp();
  } else if (event === "SIGNED_OUT") {
    currentUser = null;
    sessionId = null;
    cachedTasks = [];
    showAuth();
  }
});

(async () => {
  const user = await initAuth();
  if (user) {
    await showApp();
  } else {
    showAuth();
  }
})();
