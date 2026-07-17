(() => {
  const scans = new Map();
  const unsafe = /\b(submit|next|continue|apply|signature|certif|captcha|payment|credit card|password)\b/i;
  const sensitive = /\b(gender|sex|race|ethnic|disab|veteran|sponsor|authorization|authorized|salary|compensation|consent|certif|signature|pronoun|citizen)\b/i;
  const text = (v = "") => String(v).replace(/\s+/g, " ").trim();
  const visible = (el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0;
  };
  function labelFor(el) {
    const bits = [];
    if (el.labels) bits.push(...[...el.labels].map((l) => l.innerText));
    const labelled = el.getAttribute("aria-labelledby");
    if (labelled) bits.push(...labelled.split(/\s+/).map((id) => document.getElementById(id)?.innerText));
    bits.push(el.getAttribute("aria-label"), el.placeholder, el.name, el.id);
    const group = el.closest("fieldset, [role=group], .field, .application-question, [class*=question]");
    if (group) bits.push(group.querySelector("legend, label, [class*=label]")?.innerText);
    return text(bits.filter(Boolean).join(" | "));
  }
  const cleanTitle = (value) => text(value).replace(/\s*(?:Required)?\s*\*+\s*$/i, "").replace(/\s+Required$/i, "");
  function fieldLabels(el) {
    const question = labelFor(el), labelled = el.getAttribute("aria-labelledby");
    const nearbyLabel = el.closest("fieldset, [role=group], .field, .application-question, [class*=question]")?.querySelector("legend, label, [class*=label]")?.innerText;
    const visibleLabel = text(el.labels?.[0]?.innerText || (labelled && labelled.split(/\s+/).map((id) => document.getElementById(id)?.innerText).filter(Boolean).join(" ")) || nearbyLabel || el.getAttribute("aria-label") || "");
    return { question, title: cleanTitle(visibleLabel || question.split(" | ")[0] || "Unlabelled field"), details: question };
  }
  function scan() {
    scans.clear();
    const controls = [...document.querySelectorAll('input, textarea, select, [role=combobox], button[aria-haspopup="listbox"]')];
    const fields = [];
    const handledGroups = new Set();
    controls.forEach((el) => {
      const isListboxButton = el.matches('button[aria-haspopup="listbox"]');
      const type = isListboxButton ? "custom-select" : (el.type || el.getAttribute("role") || el.tagName).toLowerCase();
      const { question, title, details } = fieldLabels(el);
      if (el.tagName === "INPUT" && el.parentElement?.querySelector('button[aria-haspopup="listbox"]')) return;
      if (isListboxButton) {
        const inNavigation = !!el.closest("header, nav, [role=navigation], [role=menu], [class*=header], [class*=navigation], [class*=navbar]");
        const inFormField = !!el.closest("form, fieldset, [role=group], [data-automation-id^=formField], [data-fkit-id], .field, .application-question, [class*=question]");
        const hasFieldIdentity = !!(el.name || el.getAttribute("aria-required") || /required/i.test(el.getAttribute("aria-label") || ""));
        if (inNavigation || (!inFormField && !hasFieldIdentity)) return;
      }
      if (!visible(el) || el.disabled || el.readOnly || ["hidden", "password", "file", "submit", "button", "reset", "image"].includes(type) || unsafe.test(question)) return;
      if (el.type === "radio" && el.name) {
        if (handledGroups.has(el.name)) return;
        handledGroups.add(el.name);
        const groupEls = controls.filter((candidate) => candidate.type === "radio" && candidate.name === el.name && visible(candidate));
        const container = el.closest("fieldset, [role=group], .field, .application-question, [class*=question]");
        const groupQuestion = text(container?.querySelector("legend, [class*=label]")?.innerText || question);
        const options = groupEls.map((radio) => ({ value: radio.value, label: text(radio.labels?.[0]?.innerText || radio.value) }));
        const fieldId = `f${fields.length + 1}`;
        const fingerprint = `radio-group|${groupQuestion}|${options.map((o) => o.value).join(";")}`;
        scans.set(fieldId, { els: groupEls, el, fingerprint, question: groupQuestion, type: "radio-group", options });
        fields.push({ fieldId, question: groupQuestion, title: cleanTitle(groupQuestion), details: groupQuestion, type: "radio-group", required: groupEls.some((r) => r.required), options, currentValue: groupEls.find((r) => r.checked)?.value || "", sensitive: sensitive.test(groupQuestion) });
        return;
      }
      const fieldId = `f${fields.length + 1}`;
      const options = el.tagName === "SELECT" ? [...el.options].filter((o) => o.value || text(o.textContent)).map((o) => ({ value: o.value, label: text(o.textContent) })) : [];
      const fingerprint = `${type}|${question}|${options.map((o) => o.value).join(";")}`;
      scans.set(fieldId, { el, fingerprint, question, type, options });
      const selectedItems = isListboxButton ? [...(el.parentElement?.querySelectorAll('[data-automation-selected="true"], [aria-selected="true"], [data-uxi-widget-type="selectioninputlistitem"]') || [])].map((item) => text(item.innerText)).filter(Boolean) : [];
      const buttonText = text(el.textContent);
      const currentValue = selectedItems.join(", ") || el.value || (isListboxButton && /^(select one|select|choose|please select)$/i.test(buttonText) ? "" : buttonText);
      fields.push({ fieldId, question, title, details, type, required: !!el.required || el.getAttribute("aria-required") === "true" || /required/i.test(el.getAttribute("aria-label") || ""), options, currentValue, sensitive: sensitive.test(question) });
    });
    return fields;
  }
  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }
  function fill(items) {
    const outcomes = [];
    for (const item of items) {
      const saved = scans.get(item.fieldId), el = saved?.el;
      if (!el?.isConnected || !item.approved || !item.value) { outcomes.push({ fieldId: item.fieldId, ok: false, reason: "Field unavailable or not approved" }); continue; }
      const now = saved.type === "radio-group" ? `radio-group|${saved.question}|${saved.options.map((o) => o.value).join(";")}` : `${saved.type}|${labelFor(el)}|${saved.options.map((o) => o.value).join(";")}`;
      if (now !== saved.fingerprint) { outcomes.push({ fieldId: item.fieldId, ok: false, reason: "Field changed since scan" }); continue; }
      try {
        if (saved.type === "radio-group") {
          const radio = saved.els.find((candidate) => candidate.value === item.value || text(candidate.labels?.[0]?.innerText).toLowerCase() === text(item.value).toLowerCase());
          if (!radio) throw new Error("Exact radio option unavailable");
          radio.checked = true; radio.dispatchEvent(new Event("input", { bubbles: true })); radio.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (el.tagName === "SELECT") {
          const option = [...el.options].find((o) => o.value === item.value || text(o.textContent).toLowerCase() === text(item.value).toLowerCase());
          if (!option) throw new Error("Exact option unavailable");
          el.value = option.value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (["checkbox", "radio"].includes(el.type)) {
          el.checked = true; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (saved.type === "custom-select" || (el.getAttribute("role") === "combobox" && el.tagName !== "INPUT")) throw new Error("Custom combobox requires manual entry");
        else setNativeValue(el, item.value);
        outcomes.push({ fieldId: item.fieldId, ok: true });
      } catch (error) { outcomes.push({ fieldId: item.fieldId, ok: false, reason: error.message }); }
    }
    return outcomes;
  }
  function locate(fieldId) {
    const el = scans.get(fieldId)?.el;
    if (!el?.isConnected) return false;
    const target = el.closest("fieldset, [role=group], .field, .application-question, [class*=question], [data-automation-id^=formField]") || el;
    target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    const previous = { outline: target.style.outline, outlineOffset: target.style.outlineOffset, transition: target.style.transition };
    target.style.transition = "outline-color .2s ease"; target.style.outline = "3px solid #2b7cff"; target.style.outlineOffset = "5px";
    setTimeout(() => { target.style.outline = previous.outline; target.style.outlineOffset = previous.outlineOffset; target.style.transition = previous.transition; }, 1800);
    return true;
  }
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === "SCAN_FIELDS") respond({ fields: scan(), site: location.hostname.includes("greenhouse") ? "greenhouse" : "generic" });
    if (message.type === "FILL_FIELDS") respond({ outcomes: fill(message.items || []) });
    if (message.type === "LOCATE_FIELD") respond({ ok: locate(message.fieldId) });
  });
})();
