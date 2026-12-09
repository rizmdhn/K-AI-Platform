const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");

class AccountError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function strict(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw new AccountError("Data akun tidak valid. Muat ulang halaman, lalu coba lagi.");
}
function text(value, max) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value !== value.trim() ||
    Buffer.byteLength(value) > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new AccountError("Nama atau email tidak valid. Periksa kembali isian.");
  return value;
}
function parseReference(value) {
  if (value == null) return null;
  strict(value, ["service", "username", "confirmed"]);
  const service = text(value.service, 253),
    username = text(value.username, 1024);
  if (value.confirmed !== true || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(service))
    throw new AccountError("Konfirmasi akun ClickHouse yang sudah dibuat.");
  return { service: service.toLowerCase(), username };
}
function parseCreate(value) {
  strict(value, ["name", "email", "role", "warehouse"]);
  const name = text(
    typeof value.name === "string" ? value.name.trim() : value.name,
    200,
  );
  const email = text(value.email, 254).toLowerCase();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !["USER", "ADMIN"].includes(value.role)
  )
    throw new AccountError("Isi email yang valid dan pilih role platform (USER atau ADMIN).");
  return {
    name,
    email,
    role: value.role,
    warehouse: parseReference(value.warehouse),
  };
}
function validatePassword(password, confirm, min = 8, retry = "Buka kembali tautan dari administrator, lalu coba lagi.") {
  if (
    typeof password !== "string" ||
    password.length < Math.max(8, min) ||
    Buffer.byteLength(password) > 72 ||
    password.includes("\0")
  )
    throw new AccountError(
      `Password minimal ${Math.max(8, min)} karakter dan maksimal 72 byte. ${retry}`,
    );
  if (password !== confirm) throw new AccountError(`Konfirmasi password tidak sama. ${retry}`);
  return password;
}
const activationHash = (token) =>
  createHash("sha256").update(token).digest("hex");
const INVALID_LINK = "Tautan tidak valid, sudah dipakai, atau kedaluwarsa. Minta tautan baru ke administrator.";
function newActivation() {
  const token = `kai_${randomBytes(32).toString("hex")}`;
  return {
    token,
    hash: activationHash(token),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  };
}
function accountDto(user) {
  const a = user.kaiAccount ?? {};
  return {
    id: String(user._id),
    status: a.status ?? "existing",
    role: user.role === "ADMIN" ? "ADMIN" : "USER",
    name: user.name ?? "",
    email: user.email ?? "",
    expiresAt: a.status === "pending" ? a.activationExpiresAt : undefined,
    warehouse_revocation_pending: a.warehouseRevocationPending === true,
    chatbot_cleanup_pending: a.chAclCleanupPending === true,
    warehouse:
      a.chService && a.chUsername
        ? { service: a.chService, username: a.chUsername, status: "unverified" }
        : null,
  };
}
function createAccounts({ mongoose, hasCapability, bcrypt, origin }) {
  const User = mongoose.model("User");
  if (!User.schema.path("kaiAccount"))
    User.schema.add({
      kaiAccount: {
        type: new mongoose.Schema(
          {
            status: String,
            activationHash: String,
            activationExpiresAt: Date,
            createdBy: String,
            activatedAt: Date,
            disabledAt: Date,
            disabledBy: String,
            chAclCleanupPending: Boolean,
            warehouseRevocationPending: Boolean,
            chService: String,
            chUsername: String,
          },
          { _id: false },
        ),
        select: false,
      },
    });
  const collection = User.collection;
  let indexReady;
  const ready = () =>
    (indexReady ??= collection
      .createIndex(
        { tenantId: 1, "kaiAccount.chService": 1, "kaiAccount.chUsername": 1 },
        {
          name: "kai_unique_warehouse_reference",
          unique: true,
          partialFilterExpression: {
            "kaiAccount.chService": { $type: "string" },
            "kaiAccount.chUsername": { $type: "string" },
          },
        },
      )
      .catch(() => {
        indexReady = null;
        throw new AccountError("Layanan akun sedang tidak tersedia. Silakan coba lagi beberapa saat lagi.", 503);
      }));
  const id = (value) => {
    if (typeof value !== "string" || !/^[a-f0-9]{24}$/.test(value))
      throw new AccountError("Pengguna tidak valid. Muat ulang daftar pengguna.", 400);
    return new mongoose.Types.ObjectId(value);
  };
  const find = (query, projection) =>
    collection.findOne(query, { projection, maxTimeMS: 2000 });
  const scope = (actor) => ({ tenantId: actor.tenantId ?? null });
  async function actorFor(req, write) {
    if (!req.user?.id && !req.user?._id) throw new AccountError("Sesi Anda berakhir. Silakan login ulang.", 401);
    const actor = await find(
      { _id: id(String(req.user.id ?? req.user._id)) },
      { role: 1, tenantId: 1, "kaiAccount.status": 1 },
    );
    if (
      !actor ||
      !["active", "existing"].includes(actor.kaiAccount?.status ?? "existing")
    )
      throw new AccountError("Sesi Anda berakhir. Silakan login ulang.", 401);
    const principal = {
      id: String(actor._id),
      role: actor.role,
      tenantId: actor.tenantId,
    };
    if (
      !(await hasCapability(principal, "access:admin")) ||
      !(await hasCapability(principal, write ? "manage:users" : "read:users"))
    )
      throw new AccountError("Anda tidak punya izin untuk tindakan ini.", 403);
    return actor;
  }
  async function targetFor(actor, userId, write) {
    const target = await find({ _id: id(userId), ...scope(actor) });
    if (!target) throw new AccountError("Pengguna tidak ditemukan. Muat ulang daftar pengguna.", 404);
    if (write && target.role === "ADMIN" && actor.role !== "ADMIN")
      throw new AccountError(
        "Hanya ADMIN yang dapat mengelola akun ADMIN.",
        403,
      );
    return target;
  }
  function invitation(userId, activation) {
    return {
      activationUrl: `${origin}/activate-account#userId=${userId}&token=${activation.token}`,
      expiresAt: activation.expiresAt,
    };
  }
  async function create(req) {
    const actor = await actorFor(req, true),
      input = parseCreate(req.body);
    if (input.role === "ADMIN" && actor.role !== "ADMIN")
      throw new AccountError(
        "Hanya ADMIN yang dapat membuat akun ADMIN.",
        403,
      );
    await ready();
    const a = newActivation(),
      meta = {
        status: "pending",
        activationHash: a.hash,
        activationExpiresAt: a.expiresAt,
        createdBy: String(actor._id),
      };
    if (input.warehouse)
      Object.assign(meta, {
        chService: input.warehouse.service,
        chUsername: input.warehouse.username,
      });
    // No password exists until the invitation capability is consumed.
    const user = await User.create({
      name: input.name,
      email: input.email,
      role: input.role,
      provider: "local",
      emailVerified: false,
      ...(actor.tenantId ? { tenantId: actor.tenantId } : {}),
      kaiAccount: meta,
    });
    return {
      account: accountDto(user.toObject()),
      ...invitation(String(user._id), a),
    };
  }
  // P6-10: tenant-scoped account states for the admin problem view; no hashes or credentials.
  async function problemUsers(req) {
    const actor = await actorFor(req, false);
    const users = await collection
      .find(scope(actor), { projection: { name: 1, email: 1, "kaiAccount.status": 1, "kaiAccount.warehouseRevocationPending": 1, "kaiAccount.chAclCleanupPending": 1 }, limit: 5000, maxTimeMS: 5000 })
      .toArray();
    return {
      actor: { id: String(actor._id), role: actor.role, tenantId: actor.tenantId ?? null },
      users: users.map((u) => ({
        id: String(u._id), name: u.name ?? "", email: u.email ?? "",
        status: u.kaiAccount?.status ?? "existing",
        cleanupPending: u.kaiAccount?.warehouseRevocationPending === true || u.kaiAccount?.chAclCleanupPending === true,
        cleanupParts: [...(u.kaiAccount?.warehouseRevocationPending === true ? ["warehouse"] : []), ...(u.kaiAccount?.chAclCleanupPending === true ? ["chatbot"] : [])],
      })),
    };
  }
  async function read(req) {
    const actor = await actorFor(req, false);
    return accountDto(await targetFor(actor, req.params.id, false));
  }
  async function update(req) {
    const actor = await actorFor(req, true),
      target = await targetFor(actor, req.params.id, true);
    strict(req.body, ["warehouse"]);
    if (!Object.hasOwn(req.body, "warehouse"))
      throw new AccountError("Akun ClickHouse wajib diisi.");
    const ref = parseReference(req.body.warehouse);
    await ready();
    const change = ref
      ? {
          $set: {
            "kaiAccount.chService": ref.service,
            "kaiAccount.chUsername": ref.username,
          },
        }
      : { $unset: { "kaiAccount.chService": "", "kaiAccount.chUsername": "" } };
    await collection.updateOne({ _id: target._id, ...scope(actor) }, change);
    return accountDto(await targetFor(actor, req.params.id, false));
  }
  async function reissue(req) {
    const actor = await actorFor(req, true),
      target = await targetFor(actor, req.params.id, true);
    strict(req.body, []);
    const a = newActivation();
    const result = await collection.updateOne(
      {
        _id: target._id,
        ...scope(actor),
        "kaiAccount.status": "pending",
        password: { $exists: false },
      },
      {
        $set: {
          "kaiAccount.activationHash": a.hash,
          "kaiAccount.activationExpiresAt": a.expiresAt,
        },
      },
    );
    if (!result.modifiedCount)
      throw new AccountError(
        "Tautan aktivasi baru hanya dapat dibuat untuk akun yang belum diaktifkan.",
        409,
      );
    return invitation(req.params.id, a);
  }
  async function activate(body) {
    strict(body, ["userId", "token", "password", "confirm_password"]);
    if (
      typeof body.token !== "string" ||
      !/^kai_[a-f0-9]{64}$/.test(body.token)
    )
      throw new AccountError(INVALID_LINK);
    const password = validatePassword(
      body.password,
      body.confirm_password,
      parseInt(process.env.MIN_PASSWORD_LENGTH, 10) || 8,
    );
    // Pending accounts install their first password; active accounts consume an admin-issued reset link.
    const userId = id(body.userId), hash = activationHash(body.token);
    const user = await find({ _id: userId, "kaiAccount.activationHash": hash }, { password: 1, "kaiAccount.status": 1, "kaiAccount.activationExpiresAt": 1 });
    const status = user?.kaiAccount?.status ?? "existing";
    const pending = status === "pending" && !user?.password, reset = ["active", "existing"].includes(status) && !!user?.password;
    if (!user || !(user.kaiAccount.activationExpiresAt > new Date()) || !(pending || reset)) throw new AccountError(INVALID_LINK);
    const filter = { _id: userId, "kaiAccount.activationHash": hash, "kaiAccount.activationExpiresAt": user.kaiAccount.activationExpiresAt, "kaiAccount.status": user.kaiAccount.status ?? null, password: pending ? { $exists: false } : user.password };
    const hashed = await bcrypt.hash(password, 12);
    // Token consumption and password installation are one atomic Mongo operation.
    const result = await collection.updateOne(filter, {
      $set: { password: hashed, emailVerified: true, "kaiAccount.status": "active", ...(pending ? { "kaiAccount.activatedAt": new Date() } : {}) },
      $unset: { "kaiAccount.activationHash": "", "kaiAccount.activationExpiresAt": "" },
    });
    if (!result.modifiedCount) throw new AccountError(INVALID_LINK);
    // ponytail: a failed session purge leaves old logins alive until they expire; the password itself is already replaced.
    if (reset) await clearSessions(body.userId).catch(() => {});
  }
  // The signed-in user replaces their own password; every session (this one included) ends, so all devices log in again.
  async function changePassword(req) {
    strict(req.body, ["current_password", "password", "confirm_password"]);
    const user = await find({ _id: id(String(req.user?.id ?? req.user?._id ?? "")) }, { password: 1 });
    if (!user?.password) throw new AccountError("Akun ini tidak memakai password K-AI.", 409);
    const current = req.body.current_password;
    if (typeof current !== "string" || Buffer.byteLength(current) > 72 || !(await bcrypt.compare(current, user.password)))
      throw new AccountError("Password saat ini salah.");
    const password = validatePassword(req.body.password, req.body.confirm_password, parseInt(process.env.MIN_PASSWORD_LENGTH, 10) || 8, "Periksa isian, lalu coba lagi.");
    if (password === current) throw new AccountError("Password baru harus berbeda dari password saat ini.");
    const result = await collection.updateOne({ _id: user._id, password: user.password }, { $set: { password: await bcrypt.hash(password, 12) } });
    if (!result.modifiedCount) throw new AccountError("Password akun ini baru saja berubah. Login ulang, lalu coba lagi.", 409);
    // ponytail: a failed session purge leaves old logins alive until they expire; the password itself is already replaced.
    await clearSessions(user._id).catch(() => {});
  }
  async function resetLink(req) {
    const actor = await actorFor(req, true), target = await targetFor(actor, req.params.id, true);
    strict(req.body, []);
    if (!["active", "existing"].includes(target.kaiAccount?.status ?? "existing") || !target.password)
      throw new AccountError("Reset password hanya untuk akun aktif. Akun yang belum aktif memakai tautan aktivasi.", 409);
    const a = newActivation();
    const result = await collection.updateOne(
      { _id: target._id, ...scope(actor), "kaiAccount.status": target.kaiAccount?.status ?? null, password: target.password },
      { $set: { "kaiAccount.activationHash": a.hash, "kaiAccount.activationExpiresAt": a.expiresAt } },
    );
    if (!result.modifiedCount) throw new AccountError("Akun berubah. Muat ulang, lalu coba lagi.", 409);
    return invitation(req.params.id, a);
  }
  async function setRole(req) {
    const actor = await actorFor(req, true), target = await targetFor(actor, req.params.id, true);
    strict(req.body, ["role"]);
    const role = req.body.role;
    if (!["USER", "ADMIN"].includes(role)) throw new AccountError("Pilih role USER atau ADMIN.");
    if (actor.role !== "ADMIN") throw new AccountError("Hanya ADMIN yang dapat mengubah role.", 403);
    if (String(actor._id) === String(target._id)) throw new AccountError("Anda tidak dapat mengubah role akun sendiri. Minta ADMIN lain.", 409); // also keeps at least one ADMIN
    if (target.role === role) return accountDto(target);
    const result = await collection.updateOne({ _id: target._id, ...scope(actor), role: target.role }, { $set: { role } });
    if (!result.modifiedCount) throw new AccountError("Akun berubah. Muat ulang, lalu coba lagi.", 409);
    return accountDto(await targetFor(actor, req.params.id, false));
  }
  async function updateProfile(req) {
    const actor = await actorFor(req, true), target = await targetFor(actor, req.params.id, true);
    strict(req.body, ["name", "email"]);
    const { name, email } = parseCreate({ name: req.body.name, email: req.body.email, role: "USER" });
    // A duplicate email hits LibreChat's unique index (11000), which errorResponse explains to the admin.
    await collection.updateOne({ _id: target._id, ...scope(actor) }, { $set: { name, email } });
    return accountDto(await targetFor(actor, req.params.id, false));
  }
  async function gate(req, res, next) {
    let user;
    try {
      user = await find(
        { _id: id(String(req.user.id ?? req.user._id)) },
        { "kaiAccount.status": 1 },
      );
    } catch {
      return res
        .status(503)
        .json({ message: "Account verification unavailable." });
    }
    if (!user) return res.status(401).json({ message: "Sesi Anda berakhir. Silakan login ulang." });
    if (user.kaiAccount?.status === "disabled")
      return res.status(403).json({code:"ACCOUNT_DISABLED",message:"Akun dinonaktifkan. Hubungi administrator."});
    if (user.kaiAccount?.status === "pending")
      return res.status(403).json({
        code: "ACCOUNT_ACTIVATION_REQUIRED",
        message: "Activate your account first.",
      });
    return next();
  }
  async function isPending(userId) {
    if (typeof userId !== "string" || !/^[a-f0-9]{24}$/.test(userId))
      return false;
    const user = await find({ _id: id(userId) }, { "kaiAccount.status": 1 });
    return user?.kaiAccount?.status === "pending";
  }
  async function assertCanAuthenticate(userId) {
    const user = await find({_id:id(String(userId))},{"kaiAccount.status":1,deleted:1,deletedAt:1,disabled:1,active:1});
    if (!user || user.deleted || user.deletedAt || user.disabled || user.active === false || !["active","existing"].includes(user.kaiAccount?.status??"existing"))
      throw Object.assign(new AccountError("Akun tidak aktif.",403),{code:"ACCOUNT_INACTIVE"});
  }
  async function clearSessions(userId) {
    await mongoose.model("Session").collection.deleteMany({user:{$in:[id(String(userId)),String(userId)]}},{maxTimeMS:2000});
  }
  async function isAuthenticationBlocked(userId) {
    try {await assertCanAuthenticate(userId);return false;}
    catch(error) {if(error instanceof AccountError && error.status===403)return true;throw error;}
  }
  async function issueTokens(userId,res,issue) {
    await assertCanAuthenticate(userId);
    try {
      const token=await issue();
      await assertCanAuthenticate(userId);
      return token;
    } catch(error) {
      res.removeHeader?.('Set-Cookie');
      if (error instanceof AccountError && error.status===403) await clearSessions(userId).catch(()=>{});
      throw error;
    }
  }
  async function disable(req) {
    strict(req.body,[]);
    const actor=await actorFor(req,true),target=await targetFor(actor,req.params.id,true);
    if(String(actor._id)===String(target._id)) throw new AccountError("Anda tidak dapat menonaktifkan akun sendiri.",409);
    const update = await collection.updateOne({_id:target._id,...scope(actor)},{$set:{"kaiAccount.status":"disabled","kaiAccount.warehouseRevocationPending":true,"kaiAccount.disabledAt":target.kaiAccount?.disabledAt??new Date(),"kaiAccount.disabledBy":target.kaiAccount?.disabledBy??String(actor._id)},$unset:{"kaiAccount.activationHash":"","kaiAccount.activationExpiresAt":""}});
    if (update.matchedCount !== 1) throw new AccountError("Akun berubah. Muat ulang, lalu coba lagi.",409);
    let cleanup_complete=true;
    try {await clearSessions(req.params.id);} catch {cleanup_complete=false;}
    return {account:accountDto(await targetFor(actor,req.params.id,false)),cleanup_complete};
  }
  async function agentContext(req, write = false) {
    const actor = await actorFor(req, write);
    const target = await targetFor(actor, req.params.id, write);
    const dto = accountDto(target);
    if (!["pending", "active", "existing", "disabled"].includes(dto.status))
      throw new AccountError("Akun pengguna nonaktif atau tidak tersedia.", 403);
    return {
      actor: {
        id: String(actor._id),
        role: actor.role,
        tenantId: actor.tenantId,
      },
      target: {
        id: dto.id,
        role: target.role,
        tenantId: target.tenantId,
        status: dto.status,
      },
    };
  }
  async function warehouseContext(req, write = false, revocation = false) {
    const actor = await actorFor(req, write);
    if (write) strict(req.body, []);
    const target = await targetFor(actor, req.params.id, write);
    const dto = accountDto(target);
    // Disabled accounts stay readable (status shows the revoked binding and offers release); writes need the revocation context.
    if (!["pending", "active", "existing", ...(revocation || !write ? ["disabled"] : [])].includes(dto.status))
      throw new AccountError("Akun pengguna nonaktif atau tidak tersedia.", 403);
    return {
      actor_id: String(actor._id),
      target_id: dto.id,
      status: dto.status,
      warehouse: dto.warehouse
        ? { service: dto.warehouse.service, username: dto.warehouse.username }
        : null,
    };
  }
  async function warehouseRevocationContext(req) {
    return warehouseContext(req, true, true);
  }
  async function completeWarehouseRevocation(req) {
    strict(req.body, []);
    const actor = await actorFor(req, true), target = await targetFor(actor, req.params.id, true);
    if (target.kaiAccount?.status !== 'disabled') throw new AccountError('Akun berubah. Muat ulang, lalu coba lagi.', 409);
    const update = await collection.updateOne({_id: target._id, ...scope(actor), 'kaiAccount.status': 'disabled'}, {$set: {'kaiAccount.warehouseRevocationPending': false}});
    if (update.matchedCount !== 1) throw new AccountError('Akun berubah. Muat ulang, lalu coba lagi.', 409);
    return accountDto(await targetFor(actor, req.params.id, false));
  }
  async function internalWarehouseUser(req) {
    // MCP -> platform direction only; the API -> MCP transport token is never accepted here.
    const token = process.env.KAI_PLATFORM_INTERNAL_TOKEN;
    const expected = Buffer.from(token ? `Bearer ${token}` : "");
    const actual = Buffer.from(req.headers?.authorization ?? "");
    if (
      !token ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new AccountError("Sesi Anda berakhir. Silakan login ulang.", 401);
    const target = await find({ _id: id(req.params.id) });
    if (!target) throw new AccountError("Pengguna tidak ditemukan. Muat ulang daftar pengguna.", 404);
    const dto = accountDto(target);
    if (!["active", "existing"].includes(dto.status))
      throw new AccountError("Akun pengguna nonaktif atau tidak tersedia.", 403);
    return {
      id: dto.id,
      status: dto.status,
      warehouse: dto.warehouse
        ? { service: dto.warehouse.service, username: dto.warehouse.username }
        : null,
    };
  }
  return {
    create,
    read,
    update,
    reissue,
    resetLink,
    changePassword,
    setRole,
    updateProfile,
    activate,
    gate,
    disable,
    assertCanAuthenticate,
    issueTokens,
    isAuthenticationBlocked,
    isPending,
    agentContext,
    warehouseContext,
    warehouseRevocationContext,
    completeWarehouseRevocation,
    internalWarehouseUser,
    problemUsers,
  };
}
module.exports = {
  AccountError,
  parseCreate,
  parseReference,
  validatePassword,
  newActivation,
  activationHash,
  accountDto,
  createAccounts,
};
