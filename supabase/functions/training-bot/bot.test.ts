import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ApiError, handle, type Deps } from "./bot.ts";
import { judge, type Judgement, type JudgeInput } from "./gemini.ts";
import { parseQuestions } from "./questions.ts";

const questions = parseQuestions(readFileSync(new URL("./questions/en.md", import.meta.url), "utf8"))
  .map(question => ({ ...question, approved: true }));
const sessionId = "00000000-0000-4000-8000-000000000000";

/** A small copy of the database rules, enough to play a whole chat. */
function practice(judgeAnswer: (input: JudgeInput) => Judgement | null) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const state: any = { status: "assigned", language: "en", topics: null, messages: [], score: 0, result: null };
  const inputs: JudgeInput[] = [];
  const deps: Deps = {
    questions: { en: questions, ur: null },
    judge: input => { inputs.push(input); return Promise.resolve(judgeAnswer(input)); },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rpc: (name, args: any) => {
      const add = (message: object) => state.messages.push({
        id: state.messages.length + 1, question_id: null, follow_up: null, self_mark: false, mark: null, ...message,
      });
      const answer = state.messages.find((message: { id: number }) => message.id === args.p_answer_id);
      if (name === "training_state") return Promise.resolve(structuredClone(state));
      if (name === "training_start") {
        Object.assign(state, { status: "active", topics: args.p_topics });
        add({ sender: "bot", content: args.p_message, question_id: args.p_topics[0], follow_up: 0 });
      } else if (name === "training_save_answer") {
        return Promise.resolve(add({ sender: "volunteer", content: args.p_content }));
      } else if (name === "training_allow_self_mark") answer.self_mark = true;
      else if (name === "training_save_mark") {
        Object.assign(answer, { mark: args.p_mark, marked_by: args.p_marked_by });
        add({ sender: "bot", content: args.p_reply, question_id: args.p_question_id ?? null, follow_up: args.p_follow_up ?? null });
        Object.assign(state, { score: args.p_score, result: args.p_result ?? null, status: args.p_result ? "completed" : "active" });
      } else throw new Error(name);
      return Promise.resolve(null);
    },
  };
  return { state, inputs, send: (action: string, extra = {}) => handle({ action, sessionId, ...extra }, "volunteer", deps) };
}
const fails = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof ApiError && error.message === code);

test("a good chat has 15 answers and ends with the shahadah", async () => {
  const chat = practice(() => ({ mark: "good", reply: "That helps me." }));
  await chat.send("start");
  assert.match(chat.state.messages[0].content, /May I ask you something\?\n\n.+\?$/);
  for (let count = 0; count < 15; count++) await chat.send("answer", { content: "My answer" });
  assert.deepEqual([chat.state.status, chat.state.result, chat.state.score, chat.inputs.length], ["completed", "shahadah", 24, 15]);
  const bot = chat.state.messages.filter((message: { sender: string }) => message.sender === "bot")
    .map((message: { content: string }) => message.content);
  assert.match(bot[4], /something else I want to ask/);
  assert.match(bot[12], /I want to become a Muslim[\s\S]+How does someone become a Muslim\?$/);
  assert.match(bot[15], /ready to say the Shahadah/);
  await fails(chat.send("answer", { content: "Late" }), "conflict");
  const { guides } = await chat.send("guide") as { guides: unknown[] };
  assert.equal(guides.length, 15);
});

test("each answer is judged against the question it answers", async () => {
  const chat = practice(() => ({ mark: "partly", reply: "Not clear." }));
  await chat.send("start");
  await chat.send("answer", { content: "One" });
  await chat.send("answer", { content: "Two" });
  const question = questions.find(item => item.id === chat.state.topics[0])!;
  assert.deepEqual(chat.inputs.map(input => [input.question, input.goodAnswer]), [
    [question.title, question.answer], [question.followUps[0].question, question.followUps[0].goodAnswer],
  ]);
});

test("four poor answers end the chat early", async () => {
  const chat = practice(() => ({ mark: "poor", reply: "No." }));
  await chat.send("start");
  for (let count = 0; count < 4; count++) await chat.send("answer", { content: "Bad" });
  assert.deepEqual([chat.state.status, chat.state.result], ["completed", "needs_time"]);
});

test("manual mode opens only after the AI fails, and only for that answer", async () => {
  let working = false;
  const chat = practice(() => working ? { mark: "good", reply: "Yes." } : null);
  await chat.send("start");
  await fails(chat.send("self-mark", { mark: "good" }), "conflict");
  assert.deepEqual(await chat.send("guide"), { guides: [] }, "No approved answer before the volunteer tries");
  await chat.send("answer", { content: "Saved" });
  assert.equal(((await chat.send("guide")) as { guides: unknown[] }).guides.length, 1);
  await fails(chat.send("answer", { content: "Another" }), "conflict");
  await fails(chat.send("self-mark", { mark: "perfect" }), "invalid_request");
  await chat.send("self-mark", { mark: "partly" });
  working = true;
  await chat.send("answer", { content: "Next" });
  assert.deepEqual(chat.state.messages.flatMap((message: { marked_by?: string }) => message.marked_by ?? []), ["volunteer", "ai"]);
});

test("bad requests are refused", async () => {
  const chat = practice(() => null);
  await fails(chat.send("answer", { content: "Too early" }), "conflict");
  await chat.send("start");
  await fails(chat.send("answer", { content: "  " }), "invalid_request");
  await fails(chat.send("answer", { content: "x".repeat(2001) }), "invalid_request");
  await fails(chat.send("unknown"), "invalid_request");
  await fails(chat.send("retry"), "conflict");
  chat.state.language = "ur";
  await fails(chat.send("start"), "not_ready");
});

test("Gemini retries the minute limit but not the daily limit", async () => {
  const input: JudgeInput = { language: "en", question: "Q", goodAnswer: "A", keyPoints: [], answer: "Mine" };
  const output = (text: string) => Response.json({ steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }] });
  const limit = (code: string) => Response.json({ error: { code } }, { status: 429 });
  const run = async (...responses: Response[]) => {
    const waits: number[] = [];
    let calls = 0;
    const result = await judge(input, "test-key", {
      fetcher: () => Promise.resolve(responses[calls++]), wait: ms => { waits.push(ms); return Promise.resolve(); },
    });
    return { result, calls, waits };
  };
  const good = { mark: "good", reply: "Thanks." };
  assert.deepEqual(await run(limit("rate_limit_exceeded"), output(JSON.stringify(good))), { result: good, calls: 2, waits: [4000] });
  assert.deepEqual(await run(limit("quota_exceeded")), { result: null, calls: 1, waits: [] });
  assert.deepEqual(await run(Response.json({ error: { code: "authentication" } }, { status: 401 })), { result: null, calls: 1, waits: [] });
  const broken = await run(output("not json"), output('{"mark":"great","reply":"x"}'), output('{"mark":"good","reply":" "}'));
  assert.deepEqual([broken.result, broken.calls], [null, 3]);
  assert.equal(await judge(input, undefined), null, "No key means manual mode");
});
