import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseQuestions } from "./questions.ts";
import { findAsk, nextStep, pickTopics, score, type Mark } from "./rules.ts";

const markdown = readFileSync(new URL("./questions/en.md", import.meta.url), "utf8");
const questions = parseQuestions(markdown);
const topics = [1, 2, 3];
const repeat = (mark: Mark, count: number) => Array<Mark>(count).fill(mark);

test("the English question file is complete", () => {
  assert.equal(questions.length, 58);
  assert.ok(!questions.some(question => question.id === 16 || question.id === 17));
  assert.deepEqual(questions.filter(question => question.use === "ending").map(question => question.id), [58, 59, 60]);
  assert.ok(!JSON.stringify(questions).includes("REVIEW"), "Review notes never reach the bot");
  assert.deepEqual(parseQuestions(markdown.replace(/\r?\n/g, "\r\n")), questions, "Windows line endings");
});

test("the Urdu file has the same questions as the English file", () => {
  const urdu = parseQuestions(readFileSync(new URL("./questions/ur.md", import.meta.url), "utf8"));
  const shape = (list: typeof questions) => list.map(({ id, use, keyPoints }) => ({ id, use, keyPoints: keyPoints.length }));
  assert.deepEqual(shape(urdu), shape(questions));
  assert.ok(urdu.every(question => /[\u0600-\u06ff]/.test(question.title + question.answer)));
});

test("a broken question names its number", () => {
  assert.throws(() => parseQuestions(markdown.replace(/^Status: \w+/m, "Status: aproved")), /Question 1: check "Status"/);
  assert.throws(() => parseQuestions(markdown.replace("   - Good answer:", "   - Answer:")), /Question 1: check "Follow-ups"/);
});

test("three topics, each with three follow-ups", () => {
  const asked = Array.from({ length: 12 }, (_, count) => nextStep(topics, repeat("good", count)));
  assert.deepEqual(asked, topics.flatMap(questionId => [0, 1, 2, 3].map(followUp => ({ kind: "ask", questionId, followUp }))));
});

test("16 points opens the shahadah talk and 15 does not", () => {
  const pass: Mark[] = [...repeat("good", 4), ...repeat("partly", 8)];
  const fail: Mark[] = [...repeat("good", 3), ...repeat("partly", 9)];
  assert.equal(score(pass), 16);
  assert.deepEqual(nextStep(topics, pass), { kind: "ask", questionId: 58, followUp: 0 });
  assert.equal(score(fail), 15);
  assert.deepEqual(nextStep(topics, fail), { kind: "end", result: "needs_time" });
});

test("the shahadah talk has three answers and does not change the score", () => {
  const marks: Mark[] = [...repeat("good", 12), ...repeat("poor", 3)];
  assert.deepEqual(nextStep(topics, marks.slice(0, 14)), { kind: "ask", questionId: 59, followUp: 0 });
  assert.deepEqual(nextStep(topics, marks), { kind: "end", result: "shahadah" });
  assert.equal(score(marks), 24);
});

test("four poor answers in a row end early", () => {
  assert.equal(nextStep(topics, repeat("poor", 3)).kind, "ask");
  assert.deepEqual(nextStep(topics, repeat("poor", 4)), { kind: "end", result: "needs_time" });
  assert.equal(nextStep(topics, ["poor", "poor", "poor", "partly", "poor"]).kind, "ask");
});

test("only approved questions are picked, with no repeats", () => {
  const draft = questions.map(question => ({ ...question, approved: false }));
  assert.equal(pickTopics(draft), null);
  const some = draft.map(question => ({ ...question, approved: [4, 5, 6, 58, 59].includes(question.id) }));
  for (const random of [() => 0, () => 0.999, Math.random]) {
    assert.deepEqual(pickTopics(some, random)?.sort(), [4, 5, 6]);
  }
  assert.equal(pickTopics(some.map(question => question.id === 58 ? { ...question, approved: false } : question)), null);
});

test("every step has text and a good answer", () => {
  for (const question of questions) {
    for (const followUp of [0, 1, 2, 3]) {
      const ask = findAsk(questions, { questionId: question.id, followUp });
      assert.ok(ask.text && ask.goodAnswer);
    }
  }
  assert.equal(findAsk(questions, { questionId: 58, followUp: 2 }).text, "Can you help me say it?");
});
