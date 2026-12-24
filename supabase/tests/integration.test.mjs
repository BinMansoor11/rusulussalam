import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

function required(name) {
  assert.ok(process.env[name], `Set ${name} before running the integration suite`);
  return process.env[name];
}

function configuredUrl(name) {
  const value = required(name);
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
}

function configuration() {
  const api = configuredUrl("API_URL");
  const db = configuredUrl("DB_URL");
  const hostedRef = process.env.HC_DISPOSABLE_PROJECT_REF;
  if (hostedRef) {
    assert.match(hostedRef, /^[a-z0-9]{20}$/);
    assert.equal(api.origin, `https://${hostedRef}.supabase.co`);
    assert.equal(db.hostname, `db.${hostedRef}.supabase.co`);
    assert.ok(db.searchParams.get("sslmode") === "require", "Hosted PostgreSQL requires TLS");
  } else {
    const apiPort = process.env.HC_TEST_API_PORT ?? "54321";
    const dbPort = process.env.HC_TEST_DB_PORT ?? "54322";
    assert.ok(["localhost", "127.0.0.1"].some(host => api.origin === `http://${host}:${apiPort}`),
      "Use the configured local Supabase gateway");
    assert.ok(["localhost", "127.0.0.1"].includes(db.hostname) && db.port === dbPort,
      "Use the configured local PostgreSQL port");
  }
  assert.ok(["postgres:", "postgresql:"].includes(db.protocol));
  assert.ok([...db.searchParams.keys()].every(key => key === "sslmode"),
    "Only sslmode is accepted in the database URL query");
  assert.ok(db.username && db.password && db.pathname !== "/" && !db.hash);
  assert.equal(api.pathname, "/");
  assert.ok(!api.username && !api.password && !api.search && !api.hash);
  const password = decodeURIComponent(db.password);
  db.password = "";
  return { api, db, password, anon: required("ANON_KEY"), service: required("SERVICE_ROLE_KEY") };
}

function postgres(config, sqlOrArgs) {
  try {
    const environment = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("PG")),
    );
    const args = typeof sqlOrArgs === "string" ? ["-c", sqlOrArgs] : sqlOrArgs;
    return execFileSync("psql", ["-XwqAt", "-v", "ON_ERROR_STOP=1", "-d", config.db.href, ...args], {
      env: { ...environment, PGPASSWORD: config.password, PGCONNECT_TIMEOUT: "5" },
      encoding: "utf8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error("PostgreSQL fixture command failed. Check psql, connectivity, and migration state.");
  }
}

function uuid(value) {
  assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  return value;
}

async function request(config, route, { token, service = false, data, method } = {}) {
  const key = service ? config.service : config.anon;
  const response = await fetch(new URL(route, config.api), {
    method: method ?? (data === undefined ? "GET" : "POST"),
    headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  }).catch(() => { throw new Error("Supabase HTTP request failed"); });
  const text = await response.text();
  return { status: response.status, ok: response.ok, body: text ? JSON.parse(text) : null };
}

function success(response, label) {
  assert.ok(response.ok, `${label} returned HTTP ${response.status}`);
  return response.body;
}

function rpc(config, name, token, data = {}) {
  return request(config, `/rest/v1/rpc/${name}`, { token, data });
}

function denied(response, label) {
  assert.ok([401, 403, 404].includes(response.status), `${label} returned HTTP ${response.status}`);
  assert.ok(!response.ok, label);
}

function notification(frame, expected) {
  assert.ok(frame, "Expected a database Broadcast notification");
  // Realtime can add its own event ID to the database Broadcast payload.
  const { id, ...payload } = frame.payload.payload;
  if (id !== undefined) uuid(id);
  assert.deepEqual(payload, expected);
}

async function account(config, role) {
  const email = `hc-${role}-${randomUUID()}@example.com`;
  const password = `Hc9!${randomUUID()}`;
  const credentials = { email, password };
  const signupRole = role.endsWith("-volunteer") ? "volunteer" : "visitor";
  const signup = success(await request(config, "/auth/v1/signup", {
    data: { ...credentials, data: { role: "admin", signup_role: signupRole,
      full_name: "Integration test user", conversation_language: "ur" } },
  }), "signup");
  const session = success(await request(config, "/auth/v1/token?grant_type=password", {
    data: credentials,
  }), "password login");
  const id = uuid(session.user.id);
  assert.equal((signup.user ?? signup).id, id, "Signup and login refer to the same user");
  assert.ok(session.access_token, "Password login issued an access token");
  const profile = success(await rpc(config, "get_my_profile", session.access_token), "profile");
  assert.equal(profile.role, signupRole, "Signup metadata cannot create an admin");
  assert.equal(profile.application_status, signupRole === "volunteer" ? "pending" : null);
  assert.match(profile.public_id, signupRole === "volunteer" ? /^VOL-/ : /^VIS-/);
  assert.ok(!("id" in profile) && !("email" in profile) && !("full_name" in profile), "Sanitized profile");
  return { id, email, token: session.access_token, publicId: profile.public_id };
}

class Channel {
  constructor(config, chat, token) {
    const url = new URL("/realtime/v1/websocket", config.api);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("apikey", config.anon);
    url.searchParams.set("vsn", "1.0.0");
    this.socket = new WebSocket(url);
    this.topic = `realtime:conversation:${chat}`;
    this.frames = [];
    this.socket.addEventListener("message", ({ data }) => this.frames.push(JSON.parse(data)));
    this.socket.addEventListener("open", () => {
      this.send("phx_join", "join", {
        config: { private: true, broadcast: { ack: true, self: true }, presence: { enabled: false } },
        access_token: token ?? config.anon,
      });
    });
  }

  send(event, ref, payload) {
    this.socket.send(JSON.stringify({ topic: this.topic, event, ref, join_ref: "join", payload }));
  }

  async find(predicate, timeout = 12000) {
    const until = Date.now() + timeout;
    do {
      const frame = this.frames.find(predicate);
      if (frame) return frame;
      if (this.socket.readyState === WebSocket.CLOSED) break;
      await delay(25);
    } while (Date.now() < until);
  }

  async joinStatus() {
    const reply = await this.find(frame => frame.event === "phx_reply" && frame.ref === "join");
    assert.ok(reply, "Realtime did not return a channel join reply");
    return reply.payload.status;
  }

  close() {
    this.socket.close();
  }
}

test("Human Connection against a fresh disposable Supabase stack", { timeout: 180000 }, async (t) => {
  const config = configuration();
  assert.equal(postgres(config, `select not exists (select from auth.users)
    and not exists (select from public.profiles)
    and not exists (select from public.volunteers)
    and not exists (select from public.conversations)
    and not exists (select from public.messages)
    and not exists (select from public.reports)
    and not exists (select from public.cleanup_logs)`), "t", "Start with an empty migrated stack");

  let visitor, secondVisitor, firstVolunteer, secondVolunteer, admin, outsider;
  let chat, volunteer, endedChat, waitingChat, receiver;
  const channels = [];
  t.after(() => channels.forEach(channel => channel.close()));
  const open = (id, token) => {
    const channel = new Channel(config, id, token);
    channels.push(channel);
    return channel;
  };
  const call = (name, user, args) => rpc(config, name, user?.token, args);
  async function step(name, fn) {
    let completed = false;
    await t.test(name, async () => {
      await fn();
      completed = true;
    });
    assert.ok(completed, `Stopped after ${name}`);
  }

  await step("real signup, login, role checks, and RPC grants", async () => {
    visitor = await account(config, "visitor");
    secondVisitor = await account(config, "second-visitor");
    firstVolunteer = await account(config, "first-volunteer");
    secondVolunteer = await account(config, "second-volunteer");
    admin = await account(config, "admin");
    outsider = await account(config, "outsider");
    const bootstrap = email => postgres(config, ["-v", `admin_email=${email}`, "-v",
      `admin_public_id=${admin.publicId}`, "-f", "supabase/operations/bootstrap-first-admin.sql"]);
    assert.throws(() => bootstrap(visitor.email), "Bootstrap rejects a mismatched account");
    const administratorId = bootstrap(admin.email);
    assert.match(administratorId, /^ADM-[0-9A-F]{12}$/);
    assert.throws(() => bootstrap(admin.email), "Bootstrap rejects a second run");
    assert.equal(success(await call("get_my_profile", admin), "bootstrapped profile").role, "admin");
    assert.deepEqual(success(await call("admin_list_reports", admin), "empty admin report list"), []);
    assert.ok(!(await call("admin_review_volunteer", admin, {
      p_id: admin.id, p_status: "approved",
    })).ok, "An administrator cannot approve an account without an application");
    denied(await call("admin_list_reports", visitor), "visitor report list");
    denied(await call("get_my_profile"), "anonymous profile RPC");
    denied(await call("admin_assignment_dashboard", visitor), "visitor user directory access");
    denied(await call("get_my_volunteer_settings", visitor), "visitor settings read");
    denied(await call("update_volunteer_settings", visitor, {
      p_is_available: true, p_supported_languages: ["ur"],
    }), "visitor settings write");
    denied(await call("admin_review_volunteer", visitor, { p_id: visitor.id, p_status: "approved" }), "self-promotion");
    denied(await call("purge_expired_data", visitor), "visitor cleanup");
    denied(await request(config, "/rest/v1/messages?select=id", { token: visitor.token }), "direct table access");
    for (const user of [firstVolunteer, secondVolunteer]) {
      denied(await call("get_my_volunteer_settings", user), "pending volunteer settings access");
      success(await call("admin_review_volunteer", admin, { p_id: user.id, p_status: "approved" }), "admin approval");
      denied(await call("admin_list_reports", user), "volunteer admin access");
      denied(await call("admin_review_volunteer", user, { p_id: outsider.id, p_status: "approved" }), "volunteer approval");
      const settings = success(await call("get_my_volunteer_settings", user), "volunteer settings lookup");
      assert.deepEqual(settings, { is_available: true, supported_languages: ["ur"], max_active_conversations: 2 });
      postgres(config, `update public.volunteers set max_active_conversations=1 where id='${user.id}'`);
    }
  });

  await step("practice chats: bulk assignment, privacy, and marks only from the bot", async () => {
    const service = (name, data) => request(config, `/rest/v1/rpc/${name}`, { service: true, data });
    const rejected = async (promise, message) => assert.equal((await promise).body?.message, message);
    const assignTraining = (ids, actor = admin, language = "en") =>
      call("admin_assign_training", actor, { p_volunteer_ids: ids, p_language: language });
    const both = [firstVolunteer.id, secondVolunteer.id].sort();

    denied(await assignTraining(both, firstVolunteer), "volunteer assigns practice");
    denied(await call("admin_training_dashboard", firstVolunteer), "volunteer practice dashboard");
    denied(await call("get_my_training", visitor), "visitor practice list");
    await rejected(assignTraining(both, admin, "ar"), "Unsupported language");
    await rejected(assignTraining([]), "Choose 1 to 500 volunteers");
    assert.deepEqual(success(await assignTraining([...both, firstVolunteer.id, visitor.id]), "bulk assignment"),
      { assigned: both, skipped: [visitor.id] });
    const races = await Promise.all([assignTraining(both), assignTraining(both)]);
    for (const race of races) assert.deepEqual(success(race, "repeated assignment"), { assigned: [], skipped: both });

    const [training] = success(await call("get_my_training", firstVolunteer), "own practice");
    assert.equal(training.status, "assigned");
    const mine = { p_session_id: uuid(training.id), p_volunteer_id: firstVolunteer.id };
    const view = user => call("get_training_session", user, { p_session_id: training.id });
    assert.equal(success(await view(secondVolunteer), "another volunteer's practice"), null);
    denied(await view(visitor), "visitor practice access");
    const start = { ...mine, p_topics: [1, 2, 3], p_message: "Is there a God?" };
    const mark = { ...mine, p_mark: "good", p_marked_by: "ai", p_score: 2, p_reply: "Next?", p_question_id: 1, p_follow_up: 1 };
    for (const [name, args] of [
      ["training_state", mine], ["training_start", start], ["training_save_answer", { ...mine, p_content: "x" }],
      ["training_allow_self_mark", { ...mine, p_answer_id: 1 }], ["training_save_mark", { ...mark, p_answer_id: 1 }],
    ]) {
      denied(await call(name, firstVolunteer, args), `volunteer calls ${name}`);
      denied(await call(name, admin, args), `admin calls ${name}`);
    }
    denied(await request(config, "/rest/v1/training_messages?select=id", { token: firstVolunteer.token }), "direct practice access");

    await rejected(service("training_save_answer", { ...mine, p_content: "Early" }), "Training is not active");
    await rejected(service("training_start", { ...start, p_volunteer_id: secondVolunteer.id }), "Training unavailable");
    success(await service("training_start", start), "start");
    await rejected(service("training_start", start), "Training is not assigned");

    const answers = await Promise.all([1, 2].map(n => service("training_save_answer", { ...mine, p_content: `Answer ${n}` })));
    assert.equal(answers.filter(answer => answer.ok).length, 1, "Only one unmarked answer at a time");
    const answer = answers.find(item => item.ok).body;
    assert.equal((await service("training_save_mark", { ...mark, p_answer_id: answer, p_marked_by: "volunteer" })).body?.code,
      "23514", "Self-marking needs an AI failure first");
    await rejected(service("training_save_mark", { ...mark, p_answer_id: answer, p_result: "shahadah" }), "Send the next question or a result");
    const marks = await Promise.all([1, 2].map(() => service("training_save_mark", { ...mark, p_answer_id: answer })));
    assert.equal(marks.filter(item => item.ok).length, 1, "An answer is marked once");
    const hidden = success(await view(firstVolunteer), "active practice");
    assert.equal(hidden.score, null);
    assert.deepEqual(hidden.messages.map(message => message.sender), ["bot", "volunteer", "bot"]);
    assert.ok(hidden.messages.every(message => message.mark === null), "Marks are hidden until the end");
    const seen = success(await view(admin), "admin view");
    assert.equal(seen.score, 2);
    assert.equal(seen.messages[1].mark, "good");

    const last = success(await service("training_save_answer", { ...mine, p_content: "Second answer" }), "second answer");
    success(await service("training_allow_self_mark", { ...mine, p_answer_id: last }), "AI failure");
    assert.equal(success(await view(firstVolunteer), "manual mode").messages.at(-1).needs_self_mark, true);
    success(await service("training_save_mark", { ...mine, p_answer_id: last, p_mark: "partly", p_marked_by: "volunteer",
      p_score: 3, p_reply: "I need time to think.", p_result: "needs_time" }), "final mark");
    const done = success(await view(firstVolunteer), "finished practice");
    assert.deepEqual([done.status, done.result, done.score, done.messages[3].marked_by], ["completed", "needs_time", 3, "volunteer"]);
    await rejected(service("training_save_answer", { ...mine, p_content: "Late" }), "Training is not active");

    const dashboard = success(await call("admin_training_dashboard", admin), "practice dashboard");
    assert.equal(dashboard.volunteers.length, 2);
    const finished = dashboard.sessions.find(session => session.id === training.id);
    assert.deepEqual([finished.answers, finished.self_marked], [2, 1]);
    assert.deepEqual(success(await assignTraining(both), "new practice"),
      { assigned: [firstVolunteer.id], skipped: [secondVolunteer.id] });

    const again = (user, language = "ur") => call("start_my_training", user, { p_language: language });
    const finish = () => postgres(config, `update public.training_sessions set status='completed', result='needs_time',
      topics='{1,2,3}', started_at=now(), completed_at=now() where volunteer_id='${firstVolunteer.id}' and status<>'completed'`);
    denied(await again(visitor), "visitor starts practice");
    denied(await again(admin), "admin starts practice");
    await rejected(again(firstVolunteer, "ar"), "Unsupported language");
    const openId = success(await again(firstVolunteer), "unfinished practice is reopened");
    assert.equal(postgres(config, `select self_started from public.training_sessions where id='${uuid(openId)}'`), "f");
    for (let count = 0; count < 2; count++) {
      finish();
      const started = await Promise.all([again(firstVolunteer), again(firstVolunteer)]);
      assert.equal(success(started[0], "practise again"), success(started[1], "parallel practise again"));
    }
    finish();
    await rejected(again(firstVolunteer), "Practice limit reached");
    postgres(config, `update public.training_sessions set created_at=now()-interval '25 hours' where volunteer_id='${firstVolunteer.id}'`);
    success(await again(firstVolunteer), "limit resets after 24 hours");
    postgres(config, `delete from public.training_sessions where volunteer_id='${secondVolunteer.id}'`);
    await rejected(again(secondVolunteer), "Finish an assigned practice first");
  });

  const assign = (conversationId, applicant, actor = admin) => call("admin_assign_conversation", actor, {
    p_conversation_id: conversationId, p_volunteer_id: applicant.id,
  });
  await step("waiting requests, language checks, and concurrent assignments", async () => {
    const created = success(await call("request_conversation", visitor), "request");
    chat = uuid(created.id);
    assert.equal(created.status, "waiting");
    receiver = open(chat, visitor.token);
    assert.equal(await receiver.joinStatus(), "ok");
    assert.equal(success(await call("request_conversation", visitor), "repeated request").id, chat);
    denied(await assign(chat, firstVolunteer, visitor), "visitor assignment");
    success(await call("update_volunteer_settings", firstVolunteer, {
      p_is_available: true, p_supported_languages: ["en"],
    }), "English-only settings");
    assert.equal((await assign(chat, firstVolunteer)).body?.message, "Language mismatch");
    for (const languages of [[], ["fr"], ["en", "en"]]) {
      const invalid = await call("update_volunteer_settings", firstVolunteer, {
        p_is_available: true, p_supported_languages: languages,
      });
      assert.equal(invalid.body?.code, "23514");
    }
    for (const user of [firstVolunteer, secondVolunteer]) {
      success(await call("update_volunteer_settings", user, {
        p_is_available: true, p_supported_languages: ["ur"],
      }), "volunteer settings");
    }
    const candidates = [firstVolunteer, secondVolunteer];
    const claims = await Promise.all(candidates.map(user => assign(chat, user)));
    assert.equal(claims.filter(response => response.ok).length, 1);
    assert.equal(claims.find(response => !response.ok).status, 400);
    volunteer = candidates[claims.findIndex(response => response.ok)];
    const change = await receiver.find(frame => frame.event === "broadcast" && frame.payload.event === "conversation_changed");
    notification(change, { conversation_id: chat });
    const other = candidates.find(user => user !== volunteer);
    const assigned = success(await call("get_my_conversations", volunteer), "assigned conversation recovery");
    assert.equal(assigned[0].id, chat);
    assert.equal(assigned[0].visitor_public_id, visitor.publicId);
    assert.deepEqual(success(await call("get_my_conversations", other), "unassigned volunteer conversation list"), []);
    success(await call("update_volunteer_settings", other, {
      p_is_available: false, p_supported_languages: ["ur"],
    }), "take unassigned volunteer offline");
    const waiting = success(await call("request_conversation", secondVisitor), "second request");
    waitingChat = uuid(waiting.id);
    assert.equal(waiting.status, "waiting");
    assert.equal((await assign(waitingChat, volunteer)).body?.message, "Volunteer capacity reached");
    const unrelated = await call("get_conversation", outsider, { p_conversation_id: chat });
    assert.equal(success(unrelated, "unrelated chat lookup"), null);
  });

  await step("private Broadcast, stored sender identity, and publish denial", async () => {
    const sender = open(chat, volunteer.token);
    assert.equal(await sender.joinStatus(), "ok");
    assert.equal(await open(chat, outsider.token).joinStatus(), "error");
    assert.equal(await open(chat).joinStatus(), "error");
    denied(await call("send_message", outsider, { p_conversation_id: chat, p_content: "Unrelated" }), "unrelated send");
    const sent = success(await call("send_message", volunteer, {
      p_conversation_id: chat, p_content: "Integration message",
    }), "message");
    assert.equal(sent.sender_public_id, volunteer.publicId);
    assert.equal(sent.sender_role, "volunteer");
    assert.ok(!("sender_id" in sent));
    const unread = user => call("get_unread_conversation_counts", user);
    const mark = user => call("mark_conversation_read", user, { p_conversation_id: chat, p_message_id: sent.id });
    denied(await unread(), "anonymous unread counts");
    assert.deepEqual(success(await unread(outsider), "unrelated unread counts"), []);
    denied(await mark(outsider), "unrelated read position");
    assert.deepEqual(success(await unread(volunteer), "sender unread counts"), []);
    assert.deepEqual(success(await unread(visitor), "recipient unread counts"), [
      { conversation_id: chat, unread_count: 1 },
    ]);
    success(await mark(visitor), "mark a displayed message read");
    success(await mark(visitor), "repeat a read update");
    assert.deepEqual(success(await unread(visitor), "updated unread counts"), []);
    const history = success(await call("get_messages", visitor, { p_conversation_id: chat }), "history");
    assert.ok(history.some(message => message.id === sent.id && message.content === "Integration message"));
    assert.deepEqual(success(await call("get_messages", outsider, { p_conversation_id: chat }), "unrelated history"), []);
    const event = await receiver.find(frame => frame.event === "broadcast" && frame.payload.event === "new_message");
    notification(event, { message_id: sent.id });
    const forged = randomUUID();
    sender.send("broadcast", "forged", { type: "broadcast", event: forged, payload: {} });
    const reply = await sender.find(frame => frame.event === "phx_reply" && frame.ref === "forged", 2000);
    assert.notEqual(reply?.payload.status, "ok", "Client publish must not be acknowledged as successful");
    assert.equal(await receiver.find(frame => frame.event === "broadcast" && frame.payload.event === forged, 1500), undefined);
  });

  await step("send versus end, reports, deletion, and authorization changes", async () => {
    const [send, end] = await Promise.all([
      call("send_message", volunteer, { p_conversation_id: chat, p_content: "Racing send" }),
      call("end_conversation", volunteer, { p_conversation_id: chat }),
    ]);
    const ended = success(end, "end conversation");
    assert.equal(ended.status, "ended");
    assert.equal(ended.ended_by, "volunteer");
    if (send.ok) {
      assert.ok(Date.parse(send.body.created_at) <= Date.parse(ended.ended_at));
    } else {
      assert.equal(send.status, 400);
    }
    assert.equal((await call("send_message", volunteer, { p_conversation_id: chat, p_content: "Too late" })).status, 400);
    const report = success(await call("submit_safeguarding_report", visitor, {
      p_conversation_id: chat, p_reason: "harassment", p_notes: "Original reporter evidence",
    }), "report");
    const second = success(await call("submit_safeguarding_report", visitor, {
      p_conversation_id: chat, p_reason: "other",
    }), "second report");
    assert.notEqual(uuid(report), uuid(second));
    const pending = success(await call("admin_list_reports", admin, { p_status: "pending" }), "pending report listing");
    assert.equal(pending.length, 2);
    assert.ok(pending.every(row => !("reporter_id" in row) && !("reviewed_by" in row)));
    const older = success(await call("admin_list_reports", admin, {
      p_status: "pending", p_limit: 1, p_before: pending[0].created_at, p_before_id: pending[0].id,
    }), "report cursor");
    assert.deepEqual(older.map(row => row.id), [pending[1].id]);
    denied(await call("admin_review_report", visitor, { p_report_id: report, p_status: "reviewed" }), "visitor review");
    denied(await call("admin_review_report", volunteer, { p_report_id: report, p_status: "reviewed" }), "volunteer review");
    success(await call("admin_review_report", admin, {
      p_report_id: report, p_status: "reviewed", p_admin_notes: "Separate operator decision",
    }), "review");
    const [updated] = success(await call("admin_list_reports", admin, { p_status: "reviewed" }), "reviewed report listing");
    assert.equal(updated.id, report);
    assert.equal(updated.notes, "Original reporter evidence");
    assert.equal(updated.reason, "harassment");
    assert.equal(updated.admin_notes, "Separate operator decision");
    assert.ok(updated.reviewed_at);
    const assigned = success(await call("request_conversation", outsider), "retention fixture request");
    endedChat = uuid(assigned.id);
    assert.equal(assigned.status, "waiting");
    success(await assign(endedChat, volunteer), "retention fixture assignment");
    success(await call("send_message", outsider, { p_conversation_id: endedChat, p_content: "Retention fixture" }), "fixture message");
    success(await request(config, `/auth/v1/admin/users/${outsider.id}`, { method: "DELETE", service: true }), "account deletion");
    const oldSession = await call("get_conversation", outsider, { p_conversation_id: endedChat });
    assert.ok(oldSession.status === 401 || (oldSession.ok && oldSession.body === null), "Deleted identity loses RPC access");
    assert.equal(await open(endedChat, outsider.token).joinStatus(), "error");
    assert.equal(success(await call("get_conversation", volunteer, { p_conversation_id: endedChat }), "remaining participant").status, "ended");
  });

  await step("service-role cleanup and retention boundaries", async () => {
    const purge = async () => {
      const result = success(await request(config, "/rest/v1/rpc/purge_expired_data", { service: true, data: {} }), "cleanup");
      assert.equal(result.status, "success");
      return result;
    };
    postgres(config, `update public.conversations set created_at=now()-interval '30 days' where id='${waitingChat}';
      update public.conversations set ended_at=now()-interval '15 days' where id='${endedChat}';
      update public.conversations set flagged_at=now()-interval '89 days' where id='${chat}'`);
    const transcript = success(await call("admin_conversation_history", admin, { p_offset: 0, p_conversation_id: endedChat }), "expired transcript");
    assert.equal(transcript.transcript.expired, true);
    assert.deepEqual(transcript.transcript.messages, []);
    const first = await purge();
    const dashboard = success(await call("admin_assignment_dashboard", admin), "old waiting request");
    assert.equal(dashboard.conversations.find(row => row.id === waitingChat)?.status, "waiting");
    success(await assign(waitingChat, volunteer), "assign an old request");
    assert.equal(first.purged_messages, 1);
    assert.equal(first.purged_conversations, 0);
    postgres(config, `update public.conversations set ended_at=now()-interval '31 days' where id='${endedChat}';
      update public.conversations set flagged_at=now()-interval '91 days' where id='${chat}'`);
    const second = await purge();
    assert.ok(second.purged_messages >= 1);
    assert.equal(second.purged_conversations, 1);
    postgres(config, `update public.conversations set flagged_at=now()-interval '181 days' where id='${chat}'`);
    assert.equal((await purge()).purged_conversations, 1);
    assert.equal(postgres(config, "select count(*) from public.reports where conversation_id is null"), "2");
    postgres(config, "update public.reports set created_at=now()-interval '366 days'; update public.cleanup_logs set executed_at=now()-interval '366 days'");
    // One finished 91 days ago, the open one is recent, and the others finished today.
    const kept = Number(postgres(config, "select count(*) from public.training_sessions")) - 1;
    postgres(config, `update public.training_sessions set completed_at=now()-interval '91 days'
      where id=(select id from public.training_sessions where status='completed' and exists
        (select from public.training_messages m where m.session_id=training_sessions.id) limit 1)`);
    const final = await purge();
    assert.equal(final.purged_training, 1);
    assert.equal(postgres(config, "select count(*) from public.training_sessions"), String(kept));
    assert.equal(postgres(config, "select count(*) from public.training_messages"), "0");
    assert.equal(final.purged_reports, 2);
    assert.equal(final.purged_logs, 3);
  });
});
