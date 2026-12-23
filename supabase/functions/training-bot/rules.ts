import type { Question } from "./questions.ts";

export type Mark = "good" | "partly" | "poor";
export type Result = "shahadah" | "needs_time";
/** followUp 0 is the main question; 1 to 3 are its follow-ups. */
export type Ask = { questionId: number; followUp: number };
export type Step = ({ kind: "ask" } & Ask) | { kind: "end"; result: Result };

// Change these after testing with real volunteers. The database allows 3 topics and a score up to 24.
const TOPICS = 3;
const ANSWERS_PER_TOPIC = 4;
const TOPIC_ANSWERS = TOPICS * ANSWERS_PER_TOPIC;
const PASS_SCORE = 16;
const POOR_IN_A_ROW = 4;
const POINTS: Record<Mark, number> = { good: 2, partly: 1, poor: 0 };
/** The shahadah talk: how to become Muslim, "can you help me say it?", what to do first. */
const ENDING: Ask[] = [
  { questionId: 58, followUp: 0 },
  { questionId: 58, followUp: 2 },
  { questionId: 59, followUp: 0 },
];

/** Only the topic answers count, so the shahadah talk cannot change the result. */
export function score(marks: Mark[]) {
  return marks.slice(0, TOPIC_ANSWERS).reduce((sum, mark) => sum + POINTS[mark], 0);
}

/** Decides what the bot does next from the marks so far, oldest first. */
export function nextStep(topics: number[], marks: Mark[]): Step {
  const count = marks.length;
  if (count <= TOPIC_ANSWERS && count >= POOR_IN_A_ROW && marks.slice(-POOR_IN_A_ROW).every(mark => mark === "poor")) {
    return { kind: "end", result: "needs_time" };
  }
  if (count < TOPIC_ANSWERS) {
    return { kind: "ask", questionId: topics[Math.floor(count / ANSWERS_PER_TOPIC)], followUp: count % ANSWERS_PER_TOPIC };
  }
  if (score(marks) < PASS_SCORE) return { kind: "end", result: "needs_time" };
  const ending = ENDING[count - TOPIC_ANSWERS];
  return ending ? { kind: "ask", ...ending } : { kind: "end", result: "shahadah" };
}

/** Picks random topics. Returns null until enough questions, and the ending ones, are approved. */
export function pickTopics(questions: Question[], random: () => number = Math.random): number[] | null {
  const approved = questions.filter(question => question.approved);
  const pool = approved.filter(question => question.use === "opening").map(question => question.id);
  if (pool.length < TOPICS || !ENDING.every(ask => approved.some(question => question.id === ask.questionId))) return null;
  return Array.from({ length: TOPICS }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]);
}

/** The text to ask, and what a good answer contains. */
export function findAsk(questions: Question[], { questionId, followUp }: Ask) {
  const question = questions.find(item => item.id === questionId);
  if (!question) throw new Error(`Question ${questionId} is missing`);
  if (followUp === 0) return { text: question.title, goodAnswer: question.answer, keyPoints: question.keyPoints };
  const item = question.followUps[followUp - 1];
  if (!item) throw new Error(`Question ${questionId} has no follow-up ${followUp}`);
  return { text: item.question, goodAnswer: item.goodAnswer, keyPoints: [] };
}
