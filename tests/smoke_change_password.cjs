// Change password while logged in: page, refresh-cookie flow, validation, session purge, new login.
// Creates temporary USER/ADMIN accounts and removes them. Never calls a model.
// Run: docker exec -i kai-api-1 node < tests/smoke_change_password.cjs
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
require("module-alias").addAlias("~", "/app/api");
const mongoose = require("mongoose");
require("@librechat/data-schemas").createModels(mongoose);
const bcrypt = require("bcryptjs");
const base = `http://127.0.0.1:${process.env.PORT || 3080}`;
const prefix = `kai-change-pw-${randomUUID()}`;
const ids = [];
const call = (path, { method = "GET", token, cookie, body } = {}) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
async function login(email, password) {
  const res = await call("/api/auth/login", { method: "POST", body: { email, password } });
  return res.status === 200 ? { token: (await res.json()).token, cookie: cookieOf(res) } : null;
}
async function main() {
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  const User = mongoose.model("User");
  try {
    const email = `${prefix}@example.invalid`, old = randomBytes(12).toString("hex"), next = randomBytes(12).toString("hex");
    const u = await User.create({ name: "Temporary password test", email, role: "USER", provider: "local", emailVerified: true, password: await bcrypt.hash(old, 10) });
    ids.push(u._id);

    const page = await call("/change-password");
    assert.equal(page.status, 200, "page");
    assert.match(page.headers.get("content-security-policy") ?? "", /connect-src 'self'/);
    assert.match(await page.text(), /name="current_password"/);
    const index = await (await call("/")).text();
    assert.match(index, /kai-password-link/, "menu link script injected");

    const session = await login(email, old);
    assert.ok(session, "login with old password");
    const refreshed = await call("/api/auth/refresh", { method: "POST", cookie: session.cookie });
    assert.equal(refreshed.status, 200, "refresh cookie gives a token (page flow)");
    const token = (await refreshed.json()).token;
    assert.ok(token, "refresh returns .token");

    const post = (body, t = token) => call("/change-password", { method: "POST", token: t, body });
    assert.equal((await post({ current_password: old, password: next, confirm_password: next }, null)).status, 401, "needs login");
    const wrong = await post({ current_password: "wrong-" + old, password: next, confirm_password: next });
    assert.equal(wrong.status, 400, "wrong current password");
    assert.match(JSON.stringify(await wrong.json()), /Password saat ini salah/);
    assert.equal((await post({ current_password: old, password: next, confirm_password: next + "x" })).status, 400, "mismatch");
    assert.equal((await post({ current_password: old, password: old, confirm_password: old })).status, 400, "same password");
    const ok = await post({ current_password: old, password: next, confirm_password: next });
    assert.equal(ok.status, 200, `change: ${ok.status}`);

    assert.notEqual((await call("/api/auth/refresh", { method: "POST", cookie: session.cookie })).status, 200, "old session cleared");
    assert.equal(await login(email, old), null, "old password rejected");
    assert.ok(await login(email, next), "new password works");

    const admin = { email: `${prefix}-admin@example.invalid`, password: randomBytes(12).toString("hex") };
    ids.push((await User.create({ name: "Temporary password test", email: admin.email, role: "ADMIN", provider: "local", emailVerified: true, password: await bcrypt.hash(admin.password, 10) }))._id);
    const config = await call("/api/config", { token: (await login(admin.email, admin.password)).token });
    assert.equal(config.status, 200, "/api/config still works for ADMIN");
    console.log("ok: page, menu link, refresh flow, validation, session purge, new login; /api/config", JSON.stringify((await config.json()).modelSpecs?.list?.map((s) => s.name)));
  } finally {
    await mongoose.connection.collection("sessions").deleteMany({ user: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
    await mongoose.disconnect();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
