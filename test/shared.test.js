import test from "node:test";
import assert from "node:assert/strict";
import { normalizedOptionMatch, validateResults, buildPrompt, extractDraftFacts } from "../src/shared.js";

const fields = [{ fieldId: "f1", question: "University", type: "select-one", options: [{ value: "umich", label: "University of Michigan" }], sensitive: false }];
const profile = { facts: [{ id: "school", label: "School", value: "University of Michigan" }] };
test("matches select labels exactly after normalization", () => assert.equal(normalizedOptionMatch(" university of michigan ", fields[0].options).value, "umich"));
test("rejects invented proposals without evidence", () => assert.equal(validateResults({ results: [{ fieldId: "f1", status: "proposed", value: "umich", confidence: 1, profileEvidence: [], explanation: "" }] }, fields, profile)[0].status, "unanswered"));
test("rejects unknown evidence ids", () => assert.equal(validateResults({ results: [{ fieldId: "f1", status: "proposed", value: "umich", confidence: 1, profileEvidence: ["fake"], explanation: "" }] }, fields, profile)[0].status, "unanswered"));
test("forces sensitive fields to review", () => { const result = validateResults({ results: [{ fieldId: "s", status: "proposed", value: "Yes", confidence: 1, profileEvidence: ["school"], explanation: "" }] }, [{ fieldId: "s", options: [], sensitive: true }], profile)[0]; assert.equal(result.status, "needs_review"); });
test("prompt excludes arbitrary page HTML", () => { const prompt = buildPrompt(fields, profile); assert.match(prompt, /University/); assert.doesNotMatch(prompt, /<html/i); });
test("prompt includes saved source text and fact precedence instructions", () => {
  const prompt = buildPrompt(fields, profile, "Resume source content");
  assert.match(prompt, /FACTS are the highest-priority/);
  assert.match(prompt, /SAVED SOURCE TEXT:\nResume source content/);
  assert.match(prompt, /If FACTS conflict with SAVED SOURCE TEXT, always follow FACTS/);
});
test("accepts common model aliases and top-level arrays", () => { const result = validateResults([{ field_id: "f1", value: "University of Michigan", confidence: .9, profile_evidence: ["school"], explanation: "Matched" }], fields, profile)[0]; assert.equal(result.status, "proposed"); assert.equal(result.value, "umich"); });
test("accepts a proposal grounded by an exact source excerpt", () => {
  const result = validateResults({ results: [{ fieldId: "f1", status: "proposed", value: "University of Michigan", confidence: .9, profileEvidence: [], sourceEvidence: ["University of Michigan"], explanation: "From resume" }] }, fields, { facts: [] }, "Education: University of Michigan")[0];
  assert.equal(result.status, "proposed"); assert.equal(result.value, "umich");
});
test("rejects fabricated source evidence", () => {
  const result = validateResults({ results: [{ fieldId: "f1", status: "proposed", value: "University of Michigan", confidence: .9, profileEvidence: [], sourceEvidence: ["Made up quote"], explanation: "" }] }, fields, { facts: [] }, "Different source")[0];
  assert.equal(result.status, "unanswered");
});
test("allows the model to intentionally preserve a prepopulated value", () => {
  const currentFields = [{ fieldId: "f1", question: "Country code", type: "text", currentValue: "+1", options: [], sensitive: false }];
  const result = validateResults({ results: [{ fieldId: "f1", status: "proposed", value: "+1", confidence: .9, profileEvidence: [], sourceEvidence: [], explanation: "Existing value is appropriate" }] }, currentFields, { facts: [] }, "")[0];
  assert.equal(result.status, "proposed"); assert.equal(result.value, "+1");
});
test("extracts reviewable facts from resume contact text", () => {
  const facts = extractDraftFacts(`Kevin (Jinghan) Wu\nUX Designer based in Ann Arbor, MI.\nEmail: kevinwuu@umich.edu\nNumber: (352) 999-2210\nLinkedIn: linkedin.com/in/kevinwuu`);
  assert.deepEqual(Object.fromEntries(facts.map(({ label, value }) => [label, value])), {
    "First Name": "Kevin", "Preferred Name": "Jinghan", "Last Name": "Wu", "Full Legal Name": "Kevin Wu",
    "Current Location": "Ann Arbor, MI", Email: "kevinwuu@umich.edu", "Phone Number": "(352) 999-2210", "LinkedIn URL": "linkedin.com/in/kevinwuu"
  });
});
