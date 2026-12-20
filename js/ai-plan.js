// ai-plan.js = AI predloži zadatke, a ti odobriš prije nego se dodaju
// koristi stvari iz ai.js (GEMINI_KEY, aiSystemPrompt, aiAdd...) pa mora biti učitan poslije njega

const planBtn = document.createElement("button");
planBtn.type = "button";
planBtn.textContent = "Predloži zadatke za sedmicu";
planBtn.addEventListener("click", aiPropose);
$ai("ai-quick").append(planBtn);

// AI je tekstualni model, pa mu u pitanju tačno opišemo JSON oblik koji tražimo
async function aiAskPlan() {
  if (!GEMINI_KEY) throw new Error("nokey");
  const subjects = getSubjects().map((s) => s.name).join(", ") || "nema";
  const ask =
    "Predloži do 6 NOVIH zadataka za narednih 7 dana, koji ne ponavljaju postojeće. " +
    "Odgovori ISKLJUČIVO JSON nizom, bez dodatnog teksta. Svaki element: " +
    '{"title": tekst, "subject": tekst, "deadline": "YYYY-MM-DD", "priority": "low" ili "medium" ili "high"}. ' +
    "Subject mora biti jedan od predmeta korisnika (" + subjects + "), a ako ne paše nijedan, piši \"Opšte\". " +
    "Ako nema smisla ništa predložiti, vrati [].";

  const res = await fetch(AI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: await aiSystemPrompt() }] },
      contents: [...aiHistory.slice(-6), { role: "user", parts: [{ text: ask }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 800 }, // traži da odgovor bude JSON
    }),
  });
  if (!res.ok) throw new Error(String(res.status));

  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || [])
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join("");
  try {
    return cleanProposal(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "").trim())); // skida ``` ako ga AI doda
  } catch (err) {
    throw new Error("badplan");
  }
}

// ne vjerujemo slijepo AI-ju: provjeravamo oblik, režemo dužinu i ograničavamo broj
function cleanProposal(list) {
  const priorities = ["low", "medium", "high"];
  const today = todayStr();
  return list
    .filter((p) => p && typeof p.title === "string" && p.title.trim() && /^\d{4}-\d{2}-\d{2}$/.test(p.deadline))
    .slice(0, 8)
    .map((p) => ({
      title: p.title.trim().slice(0, 100),
      subject: String(p.subject || "Opšte"),
      deadline: p.deadline < today ? today : p.deadline, // rok ne može biti u prošlosti
      priority: priorities.includes(p.priority) ? p.priority : "medium",
    }));
}

async function aiPropose() {
  if (aiBusy) return;
  aiBusy = true;
  planBtn.disabled = true;
  const msg = aiAdd("bot", "Pravim prijedlog...");
  try {
    const list = await aiAskPlan();
    if (list.length) aiShowProposal(msg, list);
    else msg.textContent = "Nemam šta novo predložiti.";
  } catch (err) {
    msg.textContent = err.message === "badplan" ? "AI nije vratio ispravan prijedlog. Pokušaj ponovo." : aiErrorText(err);
    msg.classList.add("ai-error");
  }
  aiBusy = false;
  planBtn.disabled = false;
}

// prikazuje listu s kvačicama i dugmadima. zadaci se dodaju tek kad kliknеš "Dodaj odabrane"
function aiShowProposal(msg, list) {
  msg.textContent = "Predlažem " + list.length + " zadataka. Odaberi koje dodati:";

  const ul = document.createElement("ul");
  ul.className = "ai-proposal";
  const boxes = list.map((p) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    const text = document.createElement("span");
    text.textContent = p.title; // textContent, pa AI ne može ubaciti kod
    const small = document.createElement("small");
    small.textContent = p.subject + " · " + p.deadline + " · " + PRIORITY[p.priority];
    text.append(small);
    label.append(box, text);
    li.append(label);
    ul.append(li);
    return box;
  });

  const yes = document.createElement("button");
  yes.type = "button";
  yes.className = "ai-yes";
  yes.textContent = "Dodaj odabrane";
  const no = document.createElement("button");
  no.type = "button";
  no.textContent = "Odbaci";

  no.addEventListener("click", () => {
    msg.textContent = "Prijedlog odbačen.";
  });

  yes.addEventListener("click", async () => {
    yes.disabled = true;
    no.disabled = true;
    let added = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        if (!boxes[i].checked) continue;
        const p = list[i];
        const sub = getSubjects().find((s) => sameName(s.name, p.subject)); // nađi predmet po nazivu, a ako ga nema, id 0 daje "Opšte"
        await addTask(p.title, sub ? sub.id : 0, p.deadline, p.priority);
        added++;
      }
      msg.textContent = added ? "Dodano zadataka: " + added + "." : "Ništa nije odabrano.";
      if (added) {
        toast("Dodano zadataka: " + added);
        await update();
      }
    } catch (err) {
      msg.textContent = "Greška pri dodavanju (dodano: " + added + "). Pokušaj ponovo.";
      msg.classList.add("ai-error");
      if (added) await update();
    }
  });

  const actions = document.createElement("div");
  actions.className = "ai-actions";
  actions.append(yes, no);
  msg.append(ul, actions);
}