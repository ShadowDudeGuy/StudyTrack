// ai.js = AI asistent za rokove i raspored (Gemini preko Supabase Edge Function)

const AI_URL = SUPABASE_URL + "/functions/v1/gemini-chat";

let aiHistory = []; // razgovor, samo dok je stranica otvorena
let aiUserId = null;
let aiGreeted = false;
let aiBusy = false;

// panel i dugme ubacujemo u app-view, pa se sakriju same kad se odjaviš
(document.getElementById("app-view") || document.body).insertAdjacentHTML("beforeend", `
  <button id="ai-fab" aria-label="AI asistent">AI<span id="ai-badge" hidden></span></button>
  <section id="ai-panel" hidden>
    <header id="ai-head">
      <strong>AI asistent</strong>
      <button id="ai-close" type="button" aria-label="Zatvori">×</button>
    </header>
    <div id="ai-messages"></div>
    <div id="ai-quick">
      <button type="button">Šta je najhitnije danas?</button>
      <button type="button">Rasporedi mi zadatke za narednih 7 dana</button>
      <button type="button">Šta kasni i šta ističe sutra?</button>
    </div>
    <form id="ai-form">
      <input type="text" id="ai-text" placeholder="Pitaj za rokove ili raspored..." autocomplete="off" required>
      <button type="submit" id="ai-send">Pošalji</button>
    </form>
  </section>
`);

const $ai = (id) => document.getElementById(id);

function aiDate(offset) { // datum pomjeren za offset dana, 0 = danas, 1 = sutra
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return formatDate(d);
}

// podsjetnici se računaju lokalno, bez API-ja, pa ne troše ništa
async function aiReminders() {
  const open = (await getTasks()).filter((t) => !t.done);
  const today = aiDate(0);
  const tomorrow = aiDate(1);
  return {
    late: open.filter((t) => t.deadline && t.deadline < today),
    today: open.filter((t) => t.deadline === today),
    tomorrow: open.filter((t) => t.deadline === tomorrow),
    habits: getHabits().filter((h) => !h.dates.includes(today)),
  };
}

async function aiReminderText() {
  try {
    const r = await aiReminders();
    const names = (list) => list.map((t) => t.title).join(", ");
    const lines = [];
    if (r.late.length) lines.push("Kasniš s: " + names(r.late) + ".");
    if (r.today.length) lines.push("Rok je danas: " + names(r.today) + ".");
    if (r.tomorrow.length) lines.push("Sutra ističe: " + names(r.tomorrow) + ".");
    if (r.habits.length) lines.push("Navike za danas: " + r.habits.map((h) => h.name).join(", ") + ".");
    return lines.length ? lines.join("\n") : "Nema rokova koji gore. Pitaj me da ti rasporedim sedmicu.";
  } catch (err) {
    return "Trenutno ne mogu dohvatiti zadatke.";
  }
}

async function aiRefreshBadge() {
  try {
    const r = await aiReminders();
    const n = r.late.length + r.today.length;
    $ai("ai-badge").textContent = n;
    $ai("ai-badge").hidden = n === 0;
    $ai("ai-fab").title = n ? "Kasni ili ističe danas: " + n : "AI asistent";
  } catch (err) {
    $ai("ai-badge").hidden = true;
  }
}

// svaki put šaljemo svježe podatke, pa AI uvijek zna trenutno stanje
async function aiSystemPrompt() {
  const today = aiDate(0);
  const user = getCurrentUser();
  const tasks = (await getTasks())
    .filter((t) => !t.done)
    .slice(0, 40) // najviše 40 zadataka, da ne šaljemo previše
    .map((t) => "- " + t.title + " | " + (t.subject || subjectName(t.subjectId)) + " | rok " + (t.deadline || "bez roka") + " | prioritet " + PRIORITY[t.priority]);
  const habits = getHabits().map(
    (h) => "- " + h.name + " | danas " + (h.dates.includes(today) ? "urađeno" : "nije urađeno") + " | niz " + currentStreak(h.dates)
  );
  return [
    "Ti si asistent u aplikaciji StudyTrack (planer učenja i tracker navika). Korisnik: " + user.username + ".",
    "Pomažeš samo oko podsjetnika na rokove i raspoređivanja zadataka i navika po danima. Ako pitanje nije o tome, kratko reci da pomažeš samo s planiranjem.",
    "Pišeš na bosanskom, kratko (najviše oko 120 riječi), običan tekst bez markdowna, a liste crticom.",
    "Koristi samo zadatke i navike iz podataka ispod, ne izmišljaj nove. Ne možeš mijenjati podatke, samo savjetuješ.",
    "Današnji datum: " + today + " (" + new Date().toLocaleDateString("bs-BA", { weekday: "long" }) + ").",
    "OTVORENI ZADACI:\n" + (tasks.join("\n") || "nema"),
    "NAVIKE:\n" + (habits.join("\n") || "nema"),
  ].join("\n");
}

async function aiAsk(text) {
  const system = await aiSystemPrompt();
  aiHistory.push({ role: "user", parts: [{ text }] });
  const res = await fetch(AI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + SUPABASE_KEY,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: aiHistory.slice(-7), // zadnjih 7 poruka, počinje s korisnikovom. manje poruka = manje tokena
      generationConfig: { maxOutputTokens: 800 },
    }),
  });
  if (!res.ok) {
    aiHistory.pop();
    throw new Error(String(res.status));
  }
  const data = await res.json();
  const answer = (data.candidates?.[0]?.content?.parts || [])
    .filter((p) => p.text && !p.thought) // ? je "ako postoji", da ne pukne kad odgovor dođe prazan
    .map((p) => p.text)
    .join("")
    .trim();
  if (!answer) {
    aiHistory.pop();
    throw new Error("empty");
  }
  aiHistory.push({ role: "model", parts: [{ text: answer }] });
  return answer;
}

function aiErrorText(err) {
  const code = Number(err.message);
  if ([400, 401, 403].includes(code)) return "Server je odbio zahtjev. Provjeri GEMINI_API_KEY u Supabase Secrets.";
  if (code === 404) return "Edge funkcija 'gemini-chat' nije pronađena na Supabaseu.";
  if (code === 429) return "Previše zahtjeva, pokušaj za minutu.";
  if (code) return "Greška " + code + ". Pokušaj ponovo.";
  return "Nema odgovora. Provjeri internet i pokušaj ponovo.";
}

function aiAdd(role, text) { // dodaje poruku u panel. textContent a ne innerHTML, da odgovor ne može ubaciti kod
  const el = document.createElement("div");
  el.className = "ai-msg ai-" + role;
  el.textContent = text;
  $ai("ai-messages").append(el);
  $ai("ai-messages").scrollTop = $ai("ai-messages").scrollHeight;
  return el;
}

async function aiSend(text) {
  if (aiBusy) return;
  aiBusy = true;
  $ai("ai-send").disabled = true;
  aiAdd("user", text);
  const wait = aiAdd("bot", "...");
  try {
    wait.textContent = await aiAsk(text);
  } catch (err) {
    wait.textContent = aiErrorText(err);
    wait.classList.add("ai-error");
  }
  aiBusy = false;
  $ai("ai-send").disabled = false;
  $ai("ai-messages").scrollTop = $ai("ai-messages").scrollHeight;
}

async function aiOpen() {
  const user = getCurrentUser();
  if (!user) return;
  $ai("ai-panel").hidden = false;
  $ai("ai-text").focus();
  if (!aiGreeted) {
    aiGreeted = true;
    aiAdd("bot", "Zdravo, " + user.username + "!\n" + (await aiReminderText()));
  }
}

// kad se promijeni korisnik, počinjemo ispočetka
async function aiSync() {
  const user = getCurrentUser();
  if (!user) return;
  if (user.id !== aiUserId) {
    aiUserId = user.id;
    aiHistory = [];
    aiGreeted = false;
    $ai("ai-messages").innerHTML = "";
    $ai("ai-panel").hidden = true;
  }
  await aiRefreshBadge();
}

// omotamo update() iz app.js, pa se značka s brojem osvježi poslije svake promjene
const aiOriginalUpdate = update;
update = async function () {
  await aiOriginalUpdate();
  await aiSync();
};

$ai("ai-fab").addEventListener("click", () => {
  if ($ai("ai-panel").hidden) aiOpen();
  else $ai("ai-panel").hidden = true;
});

$ai("ai-close").addEventListener("click", () => {
  $ai("ai-panel").hidden = true;
});

$ai("ai-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $ai("ai-text").value.trim();
  if (!text) return;
  $ai("ai-text").value = "";
  aiSend(text);
});

document.querySelectorAll("#ai-quick button").forEach((btn) => {
  btn.addEventListener("click", () => aiSend(btn.textContent));
});

// uključi dugme u meniju i polje na početnoj, koji su do sad bili isključeni
const aiNav = document.querySelector('.nav-item[data-view="assistant"]');
if (aiNav) {
  aiNav.disabled = false;
  aiNav.removeAttribute("data-view"); // bez ovoga bi ga app.js tretirao kao običan ekran
  aiNav.textContent = "AI asistent";
  aiNav.addEventListener("click", aiOpen);
}

const aiDash = document.getElementById("ai-input");
if (aiDash) {
  aiDash.disabled = false;
  aiDash.readOnly = true;
  aiDash.placeholder = "Pitaj AI asistenta o rokovima i rasporedu...";
  aiDash.addEventListener("focus", () => {
    aiOpen();
    aiDash.blur();
  });
}

aiSync();
