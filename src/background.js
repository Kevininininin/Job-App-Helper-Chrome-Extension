import { DEFAULT_SETTINGS, EMPTY_PROFILE, buildPrompt, validateResults } from "./shared.js";
let activeResolveController = null;

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const stored = await chrome.storage.local.get(["settings", "profile", "sourceText"]);
  if (!stored.settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  if (!stored.profile) await chrome.storage.local.set({ profile: EMPTY_PROFILE });
});

async function request(path, options = {}, timeoutMs = 10000) {
  const { settings = DEFAULT_SETTINGS } = await chrome.storage.local.get("settings");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${settings.endpoint.replace(/\/$/, "")}${path}`, {
      ...options, signal: controller.signal, headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}

async function resolveFields(fields, currentSourceText) {
  const stored = await chrome.storage.local.get(["settings", "profile", "sourceText"]);
  const settings = { ...DEFAULT_SETTINGS, ...stored.settings };
  const profile = stored.profile || EMPTY_PROFILE;
  if (!settings.model) throw new Error("Choose an installed Ollama model in Settings first.");
  // Prefer the panel's current value so a scan immediately after pasting cannot
  // race the asynchronous storage write. Storage remains the reload fallback.
  const sourceText = String(currentSourceText ?? stored.sourceText ?? "").trim();
  if (!profile.facts.length && !sourceText) throw new Error("Paste applicant source text or add at least one approved fact first.");
  const prompt = buildPrompt(fields, profile, sourceText);
  const body = {
      model: settings.model,
      stream: true,
      think: settings.thinking,
      keep_alive: settings.keepAlive,
      format: {
        type: "object",
        properties: { results: { type: "array", items: { type: "object", properties: {
          fieldId: { type: "string" }, status: { type: "string", enum: ["proposed", "unanswered", "needs_review"] },
          value: { type: "string" }, selectedOption: { type: "string" }, confidence: { type: "number" },
          profileEvidence: { type: "array", items: { type: "string" } }, explanation: { type: "string" }
          , sourceEvidence: { type: "array", items: { type: "string" } }
        }, required: ["fieldId", "status", "value", "confidence", "profileEvidence", "sourceEvidence", "explanation"] } } }, required: ["results"]
      },
      options: { temperature: 0 },
      messages: [{ role: "user", content: prompt }]
  };
  await chrome.runtime.sendMessage({ type: "OLLAMA_TRACE", event: "request", data: { model: settings.model, endpoint: settings.endpoint, prompt } }).catch(() => {});
  const controller = new AbortController();
  activeResolveController?.abort(); activeResolveController = controller;
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
  let content = "";
  try {
    const response = await fetch(`${settings.endpoint.replace(/\/$/, "")}/api/chat`, { method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`);
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n"); buffer = lines.pop();
      for (const line of lines) if (line.trim()) {
        const packet = JSON.parse(line), chunk = packet.message?.content || "";
        content += chunk;
        if (chunk) await chrome.runtime.sendMessage({ type: "OLLAMA_TRACE", event: "chunk", data: chunk }).catch(() => {});
      }
    }
  } catch (error) {
    if (error.name === "AbortError") throw new Error("AI generation stopped.");
    throw error;
  } finally { clearTimeout(timer); if (activeResolveController === controller) activeResolveController = null; }
  await chrome.runtime.sendMessage({ type: "OLLAMA_TRACE", event: "complete", data: content }).catch(() => {});
  let parsed;
  try { parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")); }
  catch { throw new Error("Ollama returned malformed JSON."); }
  return { validated: validateResults(parsed, fields, profile, sourceText), raw: parsed };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message.type === "OLLAMA_MODELS") {
      const data = await request("/api/tags");
      return { models: (data.models || []).map((m) => m.name) };
    }
    if (message.type === "RESOLVE_FIELDS") {
      const result = await resolveFields(message.fields, message.sourceText);
      return { results: result.validated, raw: result.raw };
    }
    if (message.type === "CANCEL_RESOLVE") { activeResolveController?.abort(); return { cancelled: true }; }
    throw new Error("Unknown background request.");
  })().then(sendResponse).catch((error) => sendResponse({ error: error.name === "AbortError" ? "Ollama request timed out." : error.message }));
  return true;
});
