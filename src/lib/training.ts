import type { Language, UserClient } from "./conversations";

export const MAX_TRAINING_SCORE = 24;
/** The database enforces this limit in start_my_training. */
export const SELF_STARTS_PER_DAY = 2;
export const trainingMarks = ["good", "partly", "poor"] as const;
export type TrainingMark = typeof trainingMarks[number];

export type Training = {
  id: string;
  language: Language;
  status: "assigned" | "active" | "completed";
  /** Null for the volunteer until the practice ends. */
  score: number | null;
  result: "shahadah" | "needs_time" | null;
  answers: number;
  created_at: string;
  completed_at: string | null;
  self_started: boolean;
};
export type TrainingMessage = {
  id: number;
  sender: "bot" | "volunteer";
  content: string;
  created_at: string;
  question_id: number | null;
  follow_up: number | null;
  needs_self_mark: boolean;
  mark: TrainingMark | null;
  marked_by: "ai" | "volunteer" | null;
};
export type TrainingSession = Training & { volunteer_public_id: string; messages: TrainingMessage[] };
export type TrainingGuide = { questionId: number; followUp: number; goodAnswer: string; keyPoints: string[] };
export type TrainingDashboard = {
  volunteers: { id: string; public_id: string; full_name: string | null; has_open_training: boolean }[];
  sessions: (Training & { volunteer_id: string; volunteer_public_id: string; self_marked: number })[];
};

export async function getMyTraining(client: UserClient) {
  const { data, error } = await client.rpc("get_my_training");
  return error || !Array.isArray(data) ? null : data as Training[];
}

/** Null when "Practise again" does not apply: no practice yet, or one is unfinished. */
export function selfStartsLeft(sessions: Training[], now = Date.now()) {
  if (!sessions.length || sessions.some(session => session.status !== "completed")) return null;
  const used = sessions.filter(session => session.self_started && Date.parse(session.created_at) > now - 86_400_000).length;
  return Math.max(0, SELF_STARTS_PER_DAY - used);
}

/** Approved answers for the volunteer's own practice. The bot sends them only when they may be shown. */
export async function getTrainingGuides(client: UserClient, sessionId: string) {
  const { data, error } = await client.functions.invoke("training-bot", {
    body: { action: "guide", sessionId }, timeout: 10_000,
  });
  return error || !Array.isArray(data?.guides) ? null : data.guides as TrainingGuide[];
}
