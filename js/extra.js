// extra.js = svijetla tema i obavijesti o rokovima

// ---------- tema ----------
const themeOverlay = document.createElement("div");
themeOverlay.id = "theme-overlay";
document.body.append(themeOverlay);

function applyTheme(light) {
  document.documentElement.classList.toggle("light", light);
  localStorage.setItem("theme", light ? "light" : "dark");
  $("theme-btn").textContent = light ? "Tamna tema" : "Svijetla tema";
}

const themeBtn = document.createElement("button");
themeBtn.id = "theme-btn";
themeBtn.className = "top-btn";
themeBtn.addEventListener("click", () => applyTheme(!document.documentElement.classList.contains("light")));

const notifyBtn = document.createElement("button");
notifyBtn.id = "notify-btn";
notifyBtn.className = "top-btn";
notifyBtn.textContent = "Obavijesti";
notifyBtn.addEventListener("click", async () => {
  if (!("Notification" in window)) return toast("Preglednik ne podržava obavijesti.", "error");
  const result = await Notification.requestPermission();
  toast(result === "granted" ? "Obavijesti uključene." : "Obavijesti nisu dozvoljene.", result === "granted" ? "" : "error");
  checkDue();
});

$("logout-btn").before(notifyBtn, themeBtn);
applyTheme(localStorage.getItem("theme") === "light");

// ---------- obavijesti ----------
// radi dok je stranica otvorena (u tabu), jednom dnevno po korisniku
async function checkDue() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const user = getCurrentUser();
  if (!user) return;
  const today = todayStr();
  const mark = today + ":" + user.id;
  if (localStorage.getItem("notified") === mark) return;

  const d = new Date();
  d.setDate(d.getDate() + 1);
  const tomorrow = formatDate(d);

  try {
    const due = (await getTasks()).filter((t) => !t.done && t.deadline && t.deadline <= tomorrow);
    if (!due.length) return;
    const parts = [
      due.filter((t) => t.deadline < today).length && "Kasni: " + due.filter((t) => t.deadline < today).length,
      due.filter((t) => t.deadline === today).length && "Rok danas: " + due.filter((t) => t.deadline === today).length,
      due.filter((t) => t.deadline === tomorrow).length && "Sutra: " + due.filter((t) => t.deadline === tomorrow).length,
    ].filter(Boolean);
    new Notification("StudyTrack", { body: parts.join(" · ") });
    localStorage.setItem("notified", mark);
  } catch (err) {
    // bez obavijesti ako ne uspije, nije bitno
  }
}

setTimeout(checkDue, 3000);
setInterval(checkDue, 10 * 60 * 1000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkDue();
});