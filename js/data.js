// data.js = sve što ima veze s podacima
// app.js zove ove funkcije, a ne dira liste direktno

// ---------- Supabase konfiguracija ----------

const SUPABASE_URL = "https://ohasljiwcbdxgamcvxkk." + "supabase.co";
const SUPABASE_KEY = "sb_publishable_c3J7CS8JmOo4A2jmMGg6wQ_LtngWLIl";

// šalje upit na Supabase REST API (tvoj server u oblaku)
async function fetchFromSupabase(table, query = "select=*") {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
  });

  if (!res.ok) {
    throw new Error("Greška pri dohvaćanju podataka sa Supabase-a: " + res.status);
  }

  return await res.json(); // vraća niz redova iz tabele na serveru
}

// briše zadatke koji odgovaraju filteru, npr. "owner=eq.123"
async function deleteTasksWhere(filter) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/tasks?${filter}`, {
    method: "DELETE",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
  });

  if (!res.ok) throw new Error("Greška pri brisanju zadataka: " + res.status);
}

// ---------- localStorage za ostale podatke ----------

// localStorage = mala memorija u pregledniku, čuva samo tekst.
// JSON.parse pretvara taj tekst nazad u listu, a "|| []" daje praznu listu ako ništa nije sačuvano
function load(key) {
  return JSON.parse(localStorage.getItem(key)) || [];
}

let users = load("users");
let subjects = load("subjects");
let habits = load("habits");

let sessionId = JSON.parse(localStorage.getItem("session")); // id ulogovanog korisnika, ili null

function saveData() { // zove se poslije svake promjene. stringify pretvara listu u tekst
  localStorage.setItem("users", JSON.stringify(users));
  localStorage.setItem("subjects", JSON.stringify(subjects));
  localStorage.setItem("habits", JSON.stringify(habits));
  localStorage.setItem("session", JSON.stringify(sessionId));
}

function newId() {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000); // vrijeme + nasumičan broj, da dva id-a nikad ne budu ista
}

function mine(list) {
  return list.filter((item) => item.userId === sessionId); // filter = zadrži samo one za koje je uslov tačan. zato svaki korisnik vidi samo svoje
}

function sameName(a, b) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// ---------- računi ----------

function getCurrentUser() {
  return users.find((u) => u.id === sessionId) || null; // find = nađi prvog koji ispunjava uslov
}

// funkcije za račune vraćaju { ok: true } ili { ok: false, error: "..." }, da app.js zna je li uspjelo
function registerUser(username, email, password) {
  username = username.trim();
  email = email.trim();
  if (users.some((u) => sameName(u.username, username))) { // some = da li iko ima isto ime
    return { ok: false, error: "Korisničko ime je zauzeto." };
  }
  const user = { id: newId(), username, email, password };
  users.push(user);
  sessionId = user.id;
  saveData();
  return { ok: true };
}

function loginUser(username, password) {
  const user = users.find((u) => sameName(u.username, username) && u.password === password);
  if (!user) return { ok: false, error: "Pogrešno korisničko ime ili lozinka." };
  sessionId = user.id;
  saveData();
  return { ok: true };
}

function logoutUser() {
  sessionId = null;
  saveData();
}

function updateProfile(username, email) {
  username = username.trim();
  if (users.some((u) => u.id !== sessionId && sameName(u.username, username))) { // zauzeto samo ako ga ima neko DRUGI
    return { ok: false, error: "Korisničko ime je zauzeto." };
  }
  const user = getCurrentUser();
  user.username = username;
  user.email = email.trim();
  saveData();
  return { ok: true };
}

function changePassword(oldPassword, newPassword) {
  const user = getCurrentUser();
  if (user.password !== oldPassword) return { ok: false, error: "Stara lozinka nije tačna." };
  user.password = newPassword;
  saveData();
  return { ok: true };
}

async function deleteAccount() { // prvo brišemo zadatke sa servera (treba nam sessionId), pa sve ostalo njegovo
  await deleteTasksWhere("owner=eq." + sessionId);
  users = users.filter((u) => u.id !== sessionId);
  subjects = subjects.filter((s) => s.userId !== sessionId);
  habits = habits.filter((h) => h.userId !== sessionId);
  logoutUser();
}

// ---------- predmeti ----------

function getSubjects() {
  return mine(subjects);
}

function addSubject(name) {
  name = name.trim();
  if (!name || getSubjects().some((s) => sameName(s.name, name))) return; // prazno ili već postoji = ne radi ništa
  subjects.push({ id: newId(), userId: sessionId, name });
  saveData();
}

async function deleteSubject(id) {
  const sub = subjects.find((s) => s.id === id);
  if (sub) { // zadaci čuvaju naziv predmeta, pa brišemo po nazivu. encodeURIComponent pravi naziv sigurnim za adresu
    await deleteTasksWhere("owner=eq." + sessionId + "&subject=eq." + encodeURIComponent(sub.name));
  }
  subjects = subjects.filter((s) => s.id !== id);
  saveData();
}

// ---------- zadaci (Supabase) ----------

async function getTasks() {
  if (!sessionId) return [];
  // dohvaća samo zadatke ulogovanog korisnika (owner = njegov id)
  return await fetchFromSupabase("tasks", `select=*&owner=eq.${sessionId}&order=id.asc`);
}

async function addTask(title, subjectId, deadline, priority) {
  // pronalazimo naziv predmeta po id-u jer Supabase tabela čuva naziv predmeta u koloni "subject"
  const sub = getSubjects().find((s) => s.id === subjectId);
  const subject = sub ? sub.name : "Opšte";

  const res = await fetch(`${SUPABASE_URL}/rest/v1/tasks`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=representation", // traži da server odmah vrati novokreirani red
    },
    body: JSON.stringify({
      title,
      subject,
      deadline: deadline || todayStr(),
      priority,
      done: false,
      owner: sessionId, // čiji je zadatak
      published: true, // stavljamo true da ga SELECT politika odmah prikaže
    }),
  });

  if (!res.ok) throw new Error("Greška pri dodavanju zadatka: " + res.status);
  const rows = await res.json();
  return rows[0];
}

async function updateTask(id, title, subject, deadline, priority) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/tasks?id=eq.${id}&owner=eq.${sessionId}`, {
    method: "PATCH", // PATCH mijenja samo navedena polja
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title, subject, deadline, priority }),
  });

  if (!res.ok) throw new Error("Greška pri izmjeni zadatka: " + res.status);
}

async function toggleTask(id) {
  // prvo pročitamo trenutno stanje zadatka sa servera da znamo da li je true ili false
  const rows = await fetchFromSupabase("tasks", `id=eq.${id}&owner=eq.${sessionId}&select=done`);
  if (!rows.length) return;

  const res = await fetch(`${SUPABASE_URL}/rest/v1/tasks?id=eq.${id}&owner=eq.${sessionId}`, {
    method: "PATCH",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ done: !rows[0].done }),
  });

  if (!res.ok) throw new Error("Greška pri izmjeni zadatka: " + res.status);
}

async function deleteTask(id) {
  await deleteTasksWhere(`id=eq.${id}&owner=eq.${sessionId}`);
}

// ---------- navike ----------

function getHabits() {
  return mine(habits);
}

function addHabit(name) {
  habits.push({ id: newId(), userId: sessionId, name, dates: [] }); // dates = lista dana kad je navika urađena
  saveData();
}

function toggleHabitDate(id, date) {
  const habit = habits.find((h) => h.id === id && h.userId === sessionId);
  if (habit.dates.includes(date)) {
    habit.dates = habit.dates.filter((d) => d !== date); // već označeno pa skini
  } else {
    habit.dates.push(date); // nije označeno pa dodaj
  }
  saveData();
}

function deleteHabit(id) {
  habits = habits.filter((h) => !(h.id === id && h.userId === sessionId));
  saveData();
}