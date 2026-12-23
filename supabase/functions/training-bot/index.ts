import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { corsHeaders } from "npm:@supabase/supabase-js@2.119.0/cors";
import { ApiError, handle } from "./bot.ts";
import { judge } from "./gemini.ts";
import { parseQuestions, type Question } from "./questions.ts";

function readQuestions(language: string): Question[] | null {
  let markdown: string;
  try {
    markdown = Deno.readTextFileSync(new URL(`./questions/${language}.md`, import.meta.url));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
  return parseQuestions(markdown);
}

const questions = { en: readQuestions("en"), ur: readQuestions("ur") };
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders });

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (!error) return data;
  if (error.code === "42501") throw new ApiError(404, "not_found");
  // P0001 and 23505: another tab or request changed this practice first.
  if (error.code === "P0001" || error.code === "23505") throw new ApiError(409, "conflict");
  throw new Error(`${name} failed: ${error.code}`);
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (request.method !== "POST") throw new ApiError(405, "invalid_request");
    const token = /^Bearer (.+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
    const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!data.user) throw new ApiError(401, "unauthorized");
    const body = await request.json().catch(() => null);
    return reply(await handle(body, data.user.id, {
      rpc, questions, judge: input => judge(input, Deno.env.get("GEMINI_API_KEY")),
    }));
  } catch (error) {
    if (error instanceof ApiError) return reply({ error: error.message }, error.status);
    console.error(error instanceof Error ? error.message : "Unknown error");
    return reply({ error: "failed" }, 500);
  }
});
