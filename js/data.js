// data.js = sve što ima veze s podacima
// app.js zove ove funkcije, a ne dira liste direktno

// ---------- Supabase konfiguracija ----------

const SUPABASE_URL = "https://ohasljiwcbdxgamcvxkk.supabase.co";
const SUPABASE_KEY = "sb_publishable_c3J7CS8JmOo4A2jmMGg6wQ_LtngWLIl";

const sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// ---------- localStorage za navike i predmete ----------

function load(key) {
  return JSON.parse(localStorage.getItem(key)) || [];
}

let subjects = load("subjects");
let habits = load("habits");

let currentUser = null; // objekat trenutnog Supabase korisnika
let sessionId = null;   // UUID ulogovanog korisnika, ili null

function saveData() {
  localStorage.setItem("subjects", JSON.stringify(subjects));
  localStorage.setItem("habits", JSON.stringify(habits));
}

function newId() {
  return Date.now() * 1000 + Math.floor(Math.random() * 1000);
}

function mine(list) {
  return list.filter((item) => item.userId === sessionId);
}

function sameName(a, b) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// ---------- računi (Supabase Auth) ----------

function mapAuthUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    username: user.user_metadata?.username || user.email.split("@")[0],
  };
}

async function registerUser(username, email, password) {
  username = username.trim();
  email = email.trim();
  const { data, error } = await sbClient.auth.signUp({
    email,
    password,
    options: {
      data: { username },
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) return { ok: false, error: error.message };

  // Ako je uključena potvrda emaila, session je null dok korisnik ne klikne link u emailu
  if (!data.session) {
    return {
      ok: false,
      error: "Provjeri svoj email i klikni na link za potvrdu računa prije prijave.",
    };
  }

  currentUser = mapAuthUser(data.user);
  sessionId = currentUser ? currentUser.id : null;
  return { ok: true };
}

async function registerUser(username, email, password) {
  username = username.trim();
  email = email.trim();
  const { data, error } = await sbClient.auth.signUp({
    email,
    password,
    options: {
      data: { username },
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) return { ok: false, error: error.message };

  if (!data.session) {
    return {
      ok: false,
      error: "Provjeri svoj email i klikni na link za potvrdu računa prije prijave.",
    };
  }

  currentUser = mapAuthUser(data.user);
  sessionId = currentUser ? currentUser.id : null;
  return { ok: true };
}


async function loginUser(username, email, password) {
  const { data, error } = await sbClient.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    if (error.message.toLowerCase().includes("email not confirmed")) {
      return { ok: false, error: "Email još nije potvrđen. Provjeri inbox." };
    }
    return { ok: false, error: "Pogrešni podaci za prijavu." };
  }

  const savedUsername = data.user?.user_metadata?.username || "";
  if (savedUsername && !sameName(savedUsername, username)) {
    await sbClient.auth.signOut();
    return { ok: false, error: "Korisničko ime se ne podudara sa ovim emailom." };
  }

  currentUser = mapAuthUser(data.user);
  sessionId = currentUser ? currentUser.id : null;
  return { ok: true };
}



async function initAuth() {
  const { data: { session } } = await sbClient.auth.getSession();
  currentUser = mapAuthUser(session?.user || null);
  sessionId = currentUser ? currentUser.id : null;
  return currentUser;
}

function getCurrentUser() {
  return currentUser;
}

async function logoutUser() {
  await sbClient.auth.signOut();
  currentUser = null;
  sessionId = null;
}

async function updateProfile(username, email) {
  username = username.trim();
  email = email.trim();
  const updates = { data: { username } };
  if (email && email !== currentUser.email) updates.email = email;

  const { data, error } = await sbClient.auth.updateUser(updates);
  if (error) return { ok: false, error: error.message };
  currentUser = mapAuthUser(data.user);
  return { ok: true };
}

async function changePassword(oldPassword, newPassword) {
  const check = await sbClient.auth.signInWithPassword({
    email: currentUser.email,
    password: oldPassword,
  });
  if (check.error) return { ok: false, error: "Stara lozinka nije tačna." };

  const { error } = await sbClient.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

async function deleteAccount() {
  if (!sessionId) return;
  await sbClient.from("tasks").delete().eq("owner", sessionId);
  await sbClient.from("reminders").delete().eq("user_id", sessionId);
  await sbClient.from("push_subscriptions").delete().eq("user_id", sessionId);
  subjects = subjects.filter((s) => s.userId !== sessionId);
  habits = habits.filter((h) => h.userId !== sessionId);
  saveData();
  await logoutUser();
}

// ---------- predmeti ----------

function getSubjects() {
  return mine(subjects);
}

function addSubject(name) {
  name = name.trim();
  if (!name || getSubjects().some((s) => sameName(s.name, name))) return;
  subjects.push({ id: newId(), userId: sessionId, name });
  saveData();
}

async function deleteSubject(id) {
  const sub = subjects.find((s) => s.id === id);
  if (sub && sessionId) {
    await sbClient.from("tasks").delete().eq("owner", sessionId).eq("subject", sub.name);
  }
  subjects = subjects.filter((s) => s.id !== id);
  saveData();
}

// ---------- zadaci (Supabase) ----------

async function getTasks() {
  if (!sessionId) return [];
  const { data, error } = await sbClient
    .from("tasks")
    .select("*")
    .eq("owner", sessionId)
    .order("id", { ascending: true });

  if (error) throw new Error("Greška pri dohvaćanju zadataka: " + error.message);
  return data || [];
}

async function addTask(title, subjectId, deadline, priority) {
  const sub = getSubjects().find((s) => s.id === subjectId);
  const subject = sub ? sub.name : "Opšte";

  const { data, error } = await sbClient
    .from("tasks")
    .insert({
      title,
      subject,
      deadline: deadline || todayStr(),
      priority,
      done: false,
      owner: sessionId,
      published: true,
    })
    .select()
    .single();

  if (error) throw new Error("Greška pri dodavanju zadatka: " + error.message);
  return data;
}

async function updateTask(id, title, subject, deadline, priority) {
  const { error } = await sbClient
    .from("tasks")
    .update({ title, subject, deadline, priority })
    .eq("id", id)
    .eq("owner", sessionId);

  if (error) throw new Error("Greška pri izmjeni zadatka: " + error.message);
}

async function toggleTask(id) {
  const { data: row, error: fetchErr } = await sbClient
    .from("tasks")
    .select("done")
    .eq("id", id)
    .eq("owner", sessionId)
    .single();

  if (fetchErr || !row) return;

  const { error } = await sbClient
    .from("tasks")
    .update({ done: !row.done })
    .eq("id", id)
    .eq("owner", sessionId);

  if (error) throw new Error("Greška pri izmjeni zadatka: " + error.message);
}

async function deleteTask(id) {
  const { error } = await sbClient
    .from("tasks")
    .delete()
    .eq("id", id)
    .eq("owner", sessionId);

  if (error) throw new Error("Greška pri brisanju zadatka: " + error.message);
}

// ---------- server podsjetnici za Web Push ----------

async function syncReminderToServer(title, atLocalStr) {
  if (!sessionId) return;
  const remindAtIso = new Date(atLocalStr).toISOString();
  await sbClient.from("reminders").insert({
    user_id: sessionId,
    title: "StudyTrack Podsjetnik",
    body: title,
    remind_at: remindAtIso,
  });
}

// ---------- navike ----------

function getHabits() {
  return mine(habits);
}

function addHabit(name) {
  habits.push({ id: newId(), userId: sessionId, name, dates: [] });
  saveData();
}

function toggleHabitDate(id, date) {
  const habit = habits.find((h) => h.id === id && h.userId === sessionId);
  if (habit.dates.includes(date)) {
    habit.dates = habit.dates.filter((d) => d !== date);
  } else {
    habit.dates.push(date);
  }
  saveData();
}

function deleteHabit(id) {
  habits = habits.filter((h) => !(h.id === id && h.userId === sessionId));
  saveData();
}
