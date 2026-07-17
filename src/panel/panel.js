import { DEFAULT_SETTINGS, EMPTY_PROFILE, extractDraftFacts } from "../shared.js";
let fields = [], results = [];
const $ = (id) => document.getElementById(id);
const setStatus = (value) => $("status").textContent = value;
const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const tellTab = async (message) => {
  const tab = await activeTab();
  if (!tab?.id) throw new Error("No active browser tab found.");
  try { return await chrome.tabs.sendMessage(tab.id, message); }
  catch (error) {
    if (!String(error?.message).includes("Receiving end does not exist")) throw error;
    if (!/^https?:/i.test(tab.url || "")) throw new Error("This page does not allow extensions. Open the job application in a regular http/https tab, then refresh the page.");
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content.js"] });
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      throw new Error("Could not connect to this page. Reload the job application tab after reloading the extension, then try again.");
    }
  }
};
const appendTrace = (value) => { if (!$("showTrace").checked) return; $("trace").textContent += value; $("trace").scrollTop = $("trace").scrollHeight; };
chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== "OLLAMA_TRACE") return;
  if (message.event === "request") $("trace").textContent = `MODEL: ${message.data.model}\nENDPOINT: ${message.data.endpoint}\n\nINPUT\n${message.data.prompt}\n\nLIVE OUTPUT\n`;
  if (message.event === "chunk") appendTrace(message.data);
});
$("showTrace").onchange = async () => { $("traceWrap").hidden = !$("showTrace").checked; await chrome.storage.local.set({ showTrace: $("showTrace").checked }); };
$("clearTrace").onclick = () => $("trace").textContent = "Waiting for a scan…";

document.querySelectorAll(".tab").forEach((button) => button.onclick = () => {
  document.querySelectorAll(".tab,.view").forEach((el) => el.classList.remove("active"));
  button.classList.add("active"); $(button.dataset.view).classList.add("active");
});

document.querySelectorAll(".copy-command").forEach((button) => button.onclick = async () => {
  await navigator.clipboard.writeText(button.dataset.command);
  button.textContent = "Copied";
  button.classList.add("copied");
  setTimeout(() => { button.textContent = "Copy"; button.classList.remove("copied"); }, 1400);
});

function renderResults() {
  const root = $("results"); root.className = "cards"; root.innerHTML = "";
  if (!results.length) { root.classList.add("empty"); root.textContent = "No proposals available."; return; }
  for (const [index, result] of results.entries()) {
    const field = fields.find((f) => f.fieldId === result.fieldId);
    const card = document.createElement("div"); card.className = `card ${result.status === "needs_review" ? "review" : result.status}`;
    const row = document.createElement("div"); row.className = "row";
    const check = document.createElement("input"); check.type = "checkbox"; check.disabled = result.status === "unanswered"; check.checked = !!result.approved; check.onchange = () => { result.approved = check.checked; $("fill").disabled = !results.some((r) => r.approved); };
    const number = document.createElement("strong"); number.className = "field-index"; number.textContent = `${index + 1}.`;
    const body = document.createElement("div");
    const q = document.createElement("div"); q.className = "question"; q.textContent = field?.title || field?.question || "Unlabelled field";
    const locate = document.createElement("button"); locate.textContent = "Show"; locate.title = "Show this question on the page"; locate.style.cssText = "padding:3px 7px;margin-left:7px;font-size:11px"; locate.onclick = async () => { const response = await tellTab({ type: "LOCATE_FIELD", fieldId: result.fieldId }); if (!response?.ok) $("message").textContent = "This field is no longer available. Scan the page again."; }; q.append(" ", locate);
    const details = document.createElement("div"); details.className = "question-details muted"; details.style.fontSize = "11px"; details.style.fontWeight = "400"; details.textContent = field?.details || field?.question || "";
    const answer = document.createElement("div"); answer.className = "answer"; answer.style.fontWeight = "700"; answer.textContent = result.value || field?.currentValue || "No grounded answer";
    const meta = document.createElement("div"); meta.className = "meta"; meta.textContent = `${result.status.replace("_", " ")} · ${Math.round(result.confidence * 100)}%${result.sensitive ? " · sensitive" : ""}${result.explanation ? ` · ${result.explanation}` : ""}`;
    body.append(q, details, answer, meta); row.append(check, number, body); card.append(row); root.append(card);
  }
}

$("scan").onclick = async () => {
  try {
    setStatus("Scanning"); $("message").textContent = "";
    const scan = await tellTab({ type: "SCAN_FIELDS" }); fields = scan.fields;
    if (!fields.length) throw new Error("No eligible visible fields found on this page.");
    results = fields.map((field) => ({ fieldId: field.fieldId, status: "unanswered", value: "", confidence: 0, explanation: "Awaiting proposal", approved: false }));
    renderResults(); $("propose").disabled = false; $("approveSafe").disabled = true; $("selectAll").disabled = true; setStatus(`${fields.length} fields scanned`);
  } catch (error) { setStatus("Error"); $("message").textContent = error.message; }
};
$("propose").onclick = async () => {
  try {
    setStatus("Asking Ollama"); $("message").textContent = ""; $("propose").disabled = true; $("scan").disabled = true; $("stop").hidden = false;
    const sourceText = $("importText").value;
    await chrome.storage.local.set({ sourceText });
    const response = await chrome.runtime.sendMessage({ type: "RESOLVE_FIELDS", fields, sourceText });
    if (response.error) throw new Error(response.error);
    results = response.results.map((r) => ({ ...r, approved: false })); renderResults(); setStatus(`${fields.length} fields`); $("approveSafe").disabled = false; $("selectAll").disabled = false;
    if (results.every((r) => r.status === "unanswered")) $("message").textContent = "Ollama responded, but none of its answers passed validation. Open the live transcript to inspect the exact output.";
  } catch (error) { setStatus(error.message === "AI generation stopped." ? "Stopped" : "Error"); $("message").textContent = error.message; }
  finally { $("propose").disabled = false; $("scan").disabled = false; $("stop").hidden = true; }
};
$("stop").onclick = async () => { $("stop").disabled = true; await chrome.runtime.sendMessage({ type: "CANCEL_RESOLVE" }); $("stop").disabled = false; };
$("selectAll").onclick = () => { const eligible = results.filter((r) => r.status !== "unanswered"); const select = eligible.some((r) => !r.approved); eligible.forEach((r) => r.approved = select); renderResults(); $("fill").disabled = !results.some((r) => r.approved); $("selectAll").textContent = select ? "Clear all" : "Select all"; };
$("approveSafe").onclick = () => { results.forEach((r) => r.approved = r.status === "proposed" && !r.sensitive && r.confidence >= .8); renderResults(); $("fill").disabled = !results.some((r) => r.approved); };
$("fill").onclick = async () => {
  try { const response = await tellTab({ type: "FILL_FIELDS", items: results }); const ok = response.outcomes.filter((o) => o.ok).length; $("message").textContent = `Filled ${ok} field(s). Review the page carefully; nothing was submitted.`; setStatus("Review page"); }
  catch (error) { $("message").textContent = error.message; }
};

function addFactRow(fact = { id: crypto.randomUUID(), label: "", value: "", source: "manual", approved: true }) {
  const row = document.createElement("div"); row.className = "fact"; row.dataset.id = fact.id; row.dataset.source = fact.source;
  const label = document.createElement("input"); label.placeholder = "Label"; label.value = fact.label;
  const value = document.createElement("input"); value.placeholder = "Value"; value.value = fact.value;
  const approved = document.createElement("input"); approved.type = "checkbox"; approved.checked = fact.approved !== false; approved.title = "Approved";
  const remove = document.createElement("button"); remove.textContent = "×"; remove.onclick = () => row.remove();
  row.append(label, value, approved, remove); $("facts").append(row);
}
$("addFact").onclick = () => addFactRow();
$("importText").oninput = async () => chrome.storage.local.set({ sourceText: $("importText").value });
$("import").onclick = () => {
  const drafts = extractDraftFacts($("importText").value);
  const existing = new Set([...document.querySelectorAll(".fact")].map((row) => `${row.children[0].value.trim().toLocaleLowerCase()}\0${row.children[1].value.trim().toLocaleLowerCase()}`));
  let added = 0;
  for (const fact of drafts) {
    const key = `${fact.label.toLocaleLowerCase()}\0${fact.value.toLocaleLowerCase()}`;
    if (existing.has(key)) continue;
    addFactRow({ id: crypto.randomUUID(), ...fact, source: "text-import", approved: false });
    existing.add(key); added++;
  }
  setStatus(added ? `${added} draft facts created — review and approve them` : "No new contact or résumé facts found");
};
$("exportText").onclick = () => { const blob = new Blob([$("importText").value], { type: "text/plain" }); const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = "applicant-profile-source.txt"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); };
$("saveProfile").onclick = async () => {
  const button = $("saveProfile"), feedback = $("profileSaveStatus");
  button.disabled = true; button.textContent = "Saving…"; feedback.textContent = ""; feedback.className = "save-status";
  try {
    const previous = (await chrome.storage.local.get("profile")).profile || EMPTY_PROFILE;
    const facts = [...document.querySelectorAll(".fact")].map((row) => ({ id: row.dataset.id, label: row.children[0].value.trim(), value: row.children[1].value.trim(), approved: row.children[2].checked, source: row.dataset.source, updatedAt: new Date().toISOString() })).filter((f) => f.approved && f.label && f.value);
    await chrome.storage.local.set({ profile: { revision: previous.revision + 1, facts }, sourceText: $("importText").value });
    feedback.textContent = "Profile saved successfully."; feedback.classList.add("success"); setStatus("Profile saved");
  } catch (error) {
    feedback.textContent = `Save failed: ${error.message}`; feedback.classList.add("error"); setStatus("Save failed");
  } finally { button.disabled = false; button.textContent = "Save profile"; }
};
$("models").onclick = async () => { setStatus("Connecting"); const response = await chrome.runtime.sendMessage({ type: "OLLAMA_MODELS" }); if (response.error) { setStatus("Connection failed"); $("message").textContent = response.error; return; } const selected = $("model").value; $("model").innerHTML = '<option value="">Choose a model</option>'; response.models.forEach((name) => $("model").add(new Option(name, name, false, name === selected))); setStatus("Connected"); };
$("saveSettings").onclick = async () => { const settings = { endpoint: $("endpoint").value.replace(/\/$/, ""), model: $("model").value, timeoutMs: Number($("timeout").value), keepAlive: $("keepAlive").value, thinking: $("thinking").checked }; await chrome.storage.local.set({ settings }); setStatus("Settings saved"); };

async function init() {
  const stored = await chrome.storage.local.get(["settings", "profile", "sourceText", "showTrace"]), settings = { ...DEFAULT_SETTINGS, ...stored.settings }, profile = stored.profile || EMPTY_PROFILE;
  $("endpoint").value = settings.endpoint; $("timeout").value = settings.timeoutMs; $("keepAlive").value = settings.keepAlive; $("thinking").checked = settings.thinking;
  if (settings.model) $("model").add(new Option(settings.model, settings.model, true, true));
  profile.facts.forEach(addFactRow);
  $("importText").value = stored.sourceText || ""; $("showTrace").checked = !!stored.showTrace; $("traceWrap").hidden = !stored.showTrace;
}
init();
