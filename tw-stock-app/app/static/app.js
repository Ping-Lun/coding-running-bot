document.querySelectorAll("[data-autosubmit]").forEach(i => i.addEventListener("change", () => {
  // 只改文字，不能用 textContent 整個換掉：那會把檔案欄位一起刪掉，表單就送不出去
  if (i.files.length) { const form = i.form; i.closest("label").firstChild.textContent = "辨識中…（約 30 秒）"; form.submit(); }
}));
document.querySelectorAll("[data-toggle]").forEach(b => b.addEventListener("click", () => {
  const t = document.querySelector(b.dataset.toggle); t.hidden = !t.hidden;
}));
// 刪除改成「按兩次」確認：不用瀏覽器內建的 confirm 對話框（有些視窗不會顯示，按了就卡住）
document.querySelectorAll("form[data-confirm]").forEach(f => {
  const b = f.querySelector("button"), label = b.textContent;
  let timer;
  f.addEventListener("submit", e => {
    if (f.dataset.armed) { b.disabled = true; b.textContent = "刪除中…"; return; }
    e.preventDefault();
    f.dataset.armed = "1"; b.classList.add("armed"); b.textContent = "再按一次確定" + f.dataset.confirm;
    timer = setTimeout(() => { delete f.dataset.armed; b.classList.remove("armed"); b.textContent = label; }, 6000);
  });
});
const form = document.getElementById("chatform");
if (form) {
  const log = document.getElementById("log"), ta = form.message, file = form.image;
  // AI 回覆會用 **粗體**：先跳脫 HTML 再轉成粗體，避免畫面出現星號
  const fmt = s => s.replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c])).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const show = (d, text) => { if (d.classList.contains("assistant")) d.innerHTML = fmt(text); else d.textContent = text; };
  log.querySelectorAll(".msg.assistant").forEach(d => show(d, d.textContent));
  const add = (role, text) => { const d = document.createElement("div"); d.className = "msg " + role; show(d, text); log.appendChild(d); d.scrollIntoView({block: "end"}); return d; };
  file.addEventListener("change", () => file.closest("label").classList.toggle("has", file.files.length > 0));
  ta.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (!ta.value.trim() && !file.files.length) return;
    const fd = new FormData(form);
    add("user", ta.value.trim() + (file.files.length ? "（附圖）" : ""));
    const wait = add("assistant pending", "思考中…");
    ta.value = ""; file.value = ""; file.closest("label").classList.remove("has");
    try {
      const r = await fetch("/chat", {method: "POST", body: fd, signal: AbortSignal.timeout(90000)});
      wait.classList.remove("pending"); show(wait, (await r.json()).reply);
    } catch (err) {
      wait.classList.remove("pending");
      wait.textContent = err && err.name === "TimeoutError" ? "AI 太久沒回應（超過 90 秒），請再問一次。" : "連線失敗，請確認持股助理有開著，再試一次。";
    }
  });
  log.lastElementChild && log.lastElementChild.scrollIntoView({block: "end"});
}
