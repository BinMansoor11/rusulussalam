import type { Judgement, JudgeInput, Language } from "./gemini.ts";
import type { Question } from "./questions.ts";
import { findAsk, nextStep, pickTopics, score, type Ask, type Mark } from "./rules.ts";

type StoredMessage = {
  id: number;
  sender: "bot" | "volunteer";
  content: string;
  question_id: number | null;
  follow_up: number | null;
  self_mark: boolean;
  mark: Mark | null;
};
type State = {
  status: "assigned" | "active" | "completed";
  language: Language;
  topics: number[] | null;
  messages: StoredMessage[];
};
export type Deps = {
  /** Calls a database function with the service key. Throws ApiError when it fails. */
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  judge: (input: JudgeInput) => Promise<Judgement | null>;
  /** Null when this language has no question file yet. */
  questions: Record<Language, Question[] | null>;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

const isMark = (value: unknown): value is Mark => value === "good" || value === "partly" || value === "poor";

// Fixed bot messages. These need approval, like the questions.
const texts = {
  en: {
    greeting: "Hello! I am not a Muslim, but I want to learn about Islam. May I ask you something?",
    newTopic: "There is something else I want to ask.",
    shahadah: "Thank you for your patience. Your answers have touched my heart, and I think I want to become a Muslim.",
    end: {
      shahadah: "Thank you for guiding me. I am ready to say the Shahadah. May God reward you.",
      needs_time: "Thank you for talking with me. I still have doubts, so I need some time to think about this.",
    },
    self: {
      good: "Thank you. That makes sense to me.",
      partly: "I understand some of it, but it is not fully clear to me yet.",
      poor: "I am sorry, but I am still not satisfied with that answer.",
    },
  },
  ur: {
    greeting: "السلام علیکم! میں مسلمان نہیں ہوں، لیکن اسلام کے بارے میں جاننا چاہتا ہوں۔ کیا میں آپ سے کچھ پوچھ سکتا ہوں؟",
    newTopic: "میں ایک اور بات پوچھنا چاہتا ہوں۔",
    shahadah: "آپ کے صبر کا شکریہ۔ آپ کے جوابات میرے دل کو لگے ہیں، اور میرا خیال ہے کہ میں مسلمان ہونا چاہتا ہوں۔",
    end: {
      shahadah: "میری رہنمائی کرنے کا شکریہ۔ میں کلمۂ شہادت پڑھنے کے لیے تیار ہوں۔ اللہ آپ کو جزا دے۔",
      needs_time: "مجھ سے بات کرنے کا شکریہ۔ میرے ذہن میں ابھی کچھ سوال ہیں، اس لیے مجھے سوچنے کے لیے کچھ وقت چاہیے۔",
    },
    self: {
      good: "شکریہ۔ یہ بات میری سمجھ میں آ گئی۔",
      partly: "کچھ بات سمجھ میں آئی ہے، لیکن ابھی پوری طرح واضح نہیں ہوئی۔",
      poor: "معذرت، میں ابھی اس جواب سے مطمئن نہیں ہوں۔",
    },
  },
};

export async function handle(body: unknown, volunteerId: string, { rpc, judge, questions: files }: Deps): Promise<unknown> {
  const { action, sessionId, content, mark } = (body ?? {}) as Record<string, unknown>;
  if (typeof sessionId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)) {
    throw new ApiError(400, "invalid_request");
  }
  const session = { p_session_id: sessionId, p_volunteer_id: volunteerId };
  const readState = async () => {
    const state = await rpc("training_state", session) as State | null;
    if (!state) throw new ApiError(404, "not_found");
    return state;
  };
  const state = await readState();
  const questions = files[state.language];
  if (!questions) throw new ApiError(503, "not_ready");
  const text = texts[state.language];

  if (action === "start") {
    const topics = pickTopics(questions);
    if (!topics) throw new ApiError(503, "not_ready");
    const { text: question } = findAsk(questions, { questionId: topics[0], followUp: 0 });
    await rpc("training_start", { ...session, p_topics: topics, p_message: `${text.greeting}\n\n${question}` });
    return { ok: true };
  }

  const asks = state.messages.flatMap(message => message.question_id === null || message.follow_up === null ? []
    : [{ questionId: message.question_id, followUp: message.follow_up }]);

  if (action === "guide") {
    // Approved answers stay hidden while the bot still waits for an answer.
    const open = state.messages.some(message => message.self_mark && !message.mark);
    const visible = state.status === "completed" ? asks : open ? asks.slice(-1) : [];
    return { guides: visible.map(ask => {
      const { goodAnswer, keyPoints } = findAsk(questions, ask);
      return { ...ask, goodAnswer, keyPoints };
    }) };
  }

  if (state.status !== "active" || !state.topics) throw new ApiError(409, "conflict");
  const topics = state.topics;
  const ask: Ask | undefined = asks.at(-1);
  if (!ask) throw new ApiError(409, "conflict");
  let pending = state.messages.find(message => message.sender === "volunteer" && !message.mark);

  async function finish(answerId: number, given: Mark, by: "ai" | "volunteer", reaction: string) {
    const marks = [...state.messages.flatMap(message => message.mark ?? []), given];
    const step = nextStep(topics, marks);
    const parts = [reaction];
    if (step.kind === "end") parts.push(text.end[step.result]);
    else {
      if (marks.length === 12) parts.push(text.shahadah);
      else if (step.followUp === 0) parts.push(text.newTopic);
      parts.push(findAsk(questions!, step).text);
    }
    await rpc("training_save_mark", {
      ...session, p_answer_id: answerId, p_mark: given, p_marked_by: by, p_score: score(marks), p_reply: parts.join("\n\n"),
      ...(step.kind === "end" ? { p_result: step.result } : { p_question_id: step.questionId, p_follow_up: step.followUp }),
    });
    return { ok: true };
  }

  if (action === "self-mark") {
    if (!isMark(mark)) throw new ApiError(400, "invalid_request");
    if (!pending?.self_mark) throw new ApiError(409, "conflict");
    return finish(pending.id, mark, "volunteer", text.self[mark]);
  }

  if (action === "answer") {
    if (typeof content !== "string" || !content.trim() || Array.from(content).length > 2000) {
      throw new ApiError(400, "invalid_request");
    }
    if (pending) throw new ApiError(409, "conflict");
    const id = await rpc("training_save_answer", { ...session, p_content: content }) as number;
    pending = { id, sender: "volunteer", content, question_id: null, follow_up: null, self_mark: false, mark: null };
  } else if (action !== "retry") {
    throw new ApiError(400, "invalid_request");
  }

  // "retry" marks an answer that was saved but never judged, for example after a lost connection.
  if (!pending) throw new ApiError(409, "conflict");
  if (pending.self_mark) return { ok: true };
  const { text: question, goodAnswer, keyPoints } = findAsk(questions, ask);
  const judgement = await judge({ language: state.language, question, goodAnswer, keyPoints, answer: pending.content });
  if (judgement) return finish(pending.id, judgement.mark, "ai", judgement.reply);
  await rpc("training_allow_self_mark", { ...session, p_answer_id: pending.id });
  return { ok: true };
}
