import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { withBrowser } from "./browser-fixtures.mjs";

// Run the training-bot function without GEMINI_API_KEY, so every answer uses manual mode.
test("bulk practice assignment, manual marking, and admin results", { timeout: 180000 }, () =>
  withBrowser(async ({ visitor: admin, volunteer, sql }) => {
    const adminEmail = `hc-admin-${randomUUID()}@example.com`;
    const emails = ["one", "two"].map(name => `hc-practice-${name}-${randomUUID()}@example.com`);
    const password = `Hc9!${randomUUID()}`;
    const page = "/dashboard/admin?view=training";
    const session = email => sql(`select s.id from public.training_sessions s join auth.users u on u.id=s.volunteer_id where u.email='${email}'`);

    try {
      await admin.signup(adminEmail, password);
      const publicId = await admin.evaluate("document.body.innerText.match(/VIS-[0-9A-F]{12}/)[0]");
      sql(["-v", `admin_email=${adminEmail}`, "-v", `admin_public_id=${publicId}`, "-f", "supabase/operations/bootstrap-first-admin.sql"]);
      await volunteer.cdp("Page.bringToFront");
      for (const [index, email] of emails.entries()) {
        if (index) {
          await volunteer.navigate("/");
          await volunteer.cdp("Network.clearBrowserCookies");
          // Cookies are shared, so sign the administrator in again below.
        }
        await volunteer.signup(email, password, { role: "volunteer", name: `Practice ${index + 1}` });
        sql(`update public.profiles set application_status='approved' where id=(select id from auth.users where email='${email}');
          insert into public.volunteers (id) select id from auth.users where email='${email}'`);
      }

      await admin.cdp("Page.bringToFront");
      await admin.navigate("/login");
      await admin.expect("!!document.querySelector('#password')", "Login form unavailable");
      await admin.evaluate(`(document.querySelector('#email').value=${JSON.stringify(adminEmail)},
        document.querySelector('#password').value=${JSON.stringify(password)}, document.querySelector('#password').form.requestSubmit())`);
      await admin.expect("location.pathname.startsWith('/dashboard')", "Admin login failed");
      await admin.resize(1280);
      await admin.navigate(page);
      await admin.expect("document.querySelectorAll('[name=volunteerId]:enabled').length===2", "Volunteers missing");
      // Click again until the page is interactive.
      await admin.expect(`(document.querySelector('[name=volunteerId]:checked') || ${admin.button("Select all")}.click(),
        document.querySelectorAll('[name=volunteerId]:checked').length===2)`, "Select all did not work");
      await admin.press("Assign practice");
      await admin.expect(admin.text("Practice assigned: 2."), "Bulk assignment failed");
      await admin.expect("document.querySelectorAll('[name=volunteerId]:enabled').length===0", "Open practice can be assigned twice");
      await admin.screenshot("training-admin-assigned");

      const own = session(emails[1]);
      await volunteer.cdp("Page.bringToFront");
      await volunteer.mobile();
      await volunteer.navigate(`/dashboard/training/${session(emails[0])}`);
      await volunteer.expect(volunteer.text("This page could not be found"), "Another volunteer's practice is visible");
      await volunteer.navigate("/dashboard");
      await volunteer.expect(`!!document.querySelector('a[href="/dashboard/training/${own}"]')`, "Practice missing from the dashboard");
      await volunteer.screenshot("training-volunteer-dashboard");
      await volunteer.navigate(`/dashboard/training/${own}`);
      await volunteer.expect(`!!${volunteer.button("Start practice")}`, "Start button missing");
      await volunteer.press("Start practice");
      await volunteer.expect(volunteer.text("May I ask you something?"), "The bot did not start");
      for (let count = 1; count <= 4; count++) {
        await volunteer.expect("!!document.querySelector('#message') && !document.querySelector('#message').readOnly", "Answer box missing");
        await volunteer.sendMessage(`My answer ${count}`);
        await volunteer.expect(volunteer.text("mark it yourself"), "Manual mode did not open");
        await volunteer.expect(volunteer.text("Approved answer"), "Approved answer missing");
        if (count === 1) await volunteer.screenshot("training-manual-mode");
        assert.equal(await volunteer.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "Page is too wide");
        await volunteer.press("Needs work");
        await volunteer.expect(`!${volunteer.text("mark it yourself")}`, "Mark was not saved");
      }
      await volunteer.expect(volunteer.text("Practice finished."), "Four poor answers did not end the practice");
      await volunteer.expect("document.querySelectorAll('details').length===4", "Final feedback missing");
      await volunteer.screenshot("training-finished");

      await volunteer.navigate("/dashboard");
      await volunteer.expect(volunteer.text("You can start 2 more in 24 hours."), "Practise again is missing");
      await volunteer.screenshot("training-again");
      await volunteer.evaluate("document.querySelector('select[name=language]').value='ur'");
      await volunteer.press("Practise again");
      await volunteer.expect(`location.pathname.startsWith('/dashboard/training/') && !!${volunteer.button("Start practice")}`, "New practice did not open");
      await volunteer.press("Start practice");
      await volunteer.expect(volunteer.text("السلام علیکم"), "Urdu practice did not start");
      await volunteer.screenshot("training-urdu");
      sql(`update public.training_sessions set status='completed', result='needs_time', completed_at=now()
        where volunteer_id=(select id from auth.users where email='${emails[1]}') and status<>'completed'`);

      await admin.cdp("Page.bringToFront");
      await admin.navigate(page);
      await admin.expect(`${admin.text("The visitor needs time to think")} && ${admin.text("4 marked by the volunteer")}`, "Result missing");
      await admin.expect("document.querySelectorAll('[name=volunteerId]:enabled').length===1", "Finished volunteer cannot practise again");
      await admin.navigate(`/dashboard/training/${own}`);
      await admin.expect(`${admin.text("My answer 4")} && ${admin.text("marked by the volunteer")}`, "Admin transcript missing");
      assert.equal(await admin.evaluate("!!document.querySelector('#message')"), false, "Admin can only read");
      await admin.screenshot("training-admin-transcript");
    } finally {
      sql(`delete from auth.users where email in ('${[adminEmail, ...emails].join("','")}')`);
    }
  }));
