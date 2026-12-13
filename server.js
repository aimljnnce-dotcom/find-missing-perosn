const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { openDatabase } = require("./database");

function loadEnvFile() {
  try {
    const contents = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match && !Object.hasOwn(process.env, match[1])) {
        process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

loadEnvFile();

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const USERS_FILE = path.join(DATA_DIR, "citizens.json");
const DATABASE_FILE = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, "findhope.sqlite");
const COOKIE_NAME = "findhope_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const CASE_STATUSES = [
  "Report Submitted",
  "Under Verification",
  "FIR Registered",
  "Investigation Started",
  "Person Found",
  "Case Closed"
];
const loginLimits = new Map();
const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/script.js": ["script.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/case-status.css": ["case-status.css", "text/css; charset=utf-8"]
};
const DEMO_POLICE_ACCOUNTS = [
  { policeId: "FH-POLICE-01", email: "police01@example.com", password: "police01", station: "Demo Police Station 01" },
  { policeId: "FH-POLICE-02", email: "police02@example.com", password: "police02", station: "Demo Police Station 02" },
  { policeId: "FH-POLICE-03", email: "police03@example.com", password: "police03", station: "Demo Police Station 03" },
  { policeId: "FH-POLICE-04", email: "police04@example.com", password: "police04", station: "Demo Police Station 04" },
  { policeId: "FH-POLICE-05", email: "police05@example.com", password: "police05", station: "Demo Police Station 05" },
  { policeId: "FH-POLICE-06", email: "police06@example.com", password: "police06", station: "Demo Police Station 06" },
  { policeId: "FH-POLICE-07", email: "police07@example.com", password: "police07", station: "Demo Police Station 07" },
  { policeId: "FH-POLICE-08", email: "police08@example.com", password: "police08", station: "Demo Police Station 08" },
  { policeId: "FH-POLICE-09", email: "police09@example.com", password: "police09", station: "Demo Police Station 09" },
  { policeId: "FH-POLICE-10", email: "police10@example.com", password: "police10", station: "Demo Police Station 10" }
];

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 3 * 1024 * 1024) throw httpError(413, "Request body is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw httpError(400, "Request body must be valid JSON.");
  }
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizePhone(value) {
  return typeof value === "string" ? value.trim().replace(/[\s()-]/g, "") : "";
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function validPhone(value) {
  return /^\+[1-9]\d{7,14}$/.test(value);
}

function safeEqual(left, right) {
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function enforceLimit(key, limit, windowMs, message) {
  const now = Date.now();
  const attempts = (loginLimits.get(key) || []).filter(time => now - time < windowMs);
  if (attempts.length >= limit) throw httpError(429, message);
  attempts.push(now);
  loginLimits.set(key, attempts);
}

function cleanupExpiredState(sessions) {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  for (const [key, attempts] of loginLimits) {
    const recent = attempts.filter(time => now - time < 15 * 60 * 1000);
    if (recent.length) loginLimits.set(key, recent);
    else loginLimits.delete(key);
  }
}

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey.toString("hex"));
    });
  });
}

function hashPasswordSync(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function seedPasswordRecord(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { salt, passwordHash: hashPasswordSync(password, salt) };
}

async function initializeDatabase(databasePath = DATABASE_FILE, usersFile = USERS_FILE) {
  const db = openDatabase(databasePath);
  const insertCitizen = db.prepare(`
    INSERT OR IGNORE INTO citizens (id, name, email, phone, password_salt, password_hash, created_at)
    VALUES (@id, @name, @email, @phone, @salt, @passwordHash, @createdAt)
  `);
  let legacyCitizens = [];
  try {
    legacyCitizens = JSON.parse(await fsp.readFile(usersFile, "utf8"));
    if (!Array.isArray(legacyCitizens)) throw new Error("Citizen data must be a JSON array.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const initialize = db.transaction(() => {
    for (const user of legacyCitizens) {
      if (!user || !user.id || !user.name || !validEmail(user.email) || !validPhone(user.phone) ||
          !user.salt || !user.passwordHash) continue;
      insertCitizen.run({
        id: user.id,
        name: user.name,
        email: normalizeEmail(user.email),
        phone: normalizePhone(user.phone),
        salt: user.salt,
        passwordHash: user.passwordHash,
        createdAt: user.createdAt || new Date().toISOString()
      });
    }

    if (!db.prepare("SELECT 1 FROM citizens WHERE email = ?").get("citizen@example.com")) {
      const credentials = seedPasswordRecord("citizen123");
      insertCitizen.run({
        id: "demo-citizen",
        name: "Demo Citizen",
        email: "citizen@example.com",
        phone: "+919000000000",
        salt: credentials.salt,
        passwordHash: credentials.passwordHash,
        createdAt: new Date().toISOString()
      });
    }

    const insertOfficer = db.prepare(`
      INSERT OR IGNORE INTO police_officers
        (id, police_id, name, email, station, password_salt, password_hash)
      VALUES (@id, @policeId, @name, @email, @station, @salt, @passwordHash)
    `);
    const updateOfficerPassword = db.prepare(`
      UPDATE police_officers
      SET password_salt = ?, password_hash = ?
      WHERE police_id = ?
    `);
    for (const account of DEMO_POLICE_ACCOUNTS) {
      const credentials = seedPasswordRecord(account.password);
      const officer = {
        id: account.policeId,
        policeId: account.policeId,
        name: `Demo Officer ${account.policeId.slice(-2)}`,
        email: account.email,
        station: account.station,
        salt: credentials.salt,
        passwordHash: credentials.passwordHash
      };
      insertOfficer.run(officer);
      updateOfficerPassword.run(credentials.salt, credentials.passwordHash, account.policeId);
    }
  });
  initialize();
  return db;
}

function publicUser(user, role) {
  return role === "police"
    ? { id: user.id, name: user.name, email: user.email, policeId: user.police_id, station: user.station, role }
    : { id: user.id, name: user.name, email: user.email, phone: user.phone, role };
}

function setSessionCookie(response, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function clearSessionCookie(response) {
  response.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

function createSession(response, sessions, user) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { role: user.role, id: user.id, expiresAt: Date.now() + SESSION_TTL_MS });
  setSessionCookie(response, token);
}

function getCookie(request, name) {
  const prefix = `${name}=`;
  const cookie = (request.headers.cookie || "").split(";").map(value => value.trim()).find(value => value.startsWith(prefix));
  return cookie ? cookie.slice(prefix.length) : "";
}

function getSessionUser(request, db, sessions) {
  const token = getCookie(request, COOKIE_NAME);
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  const row = session.role === "police"
    ? db.prepare("SELECT id, police_id, name, email, station FROM police_officers WHERE id = ? AND active = 1").get(session.id)
    : db.prepare("SELECT id, name, email, phone FROM citizens WHERE id = ?").get(session.id);
  if (!row) {
    sessions.delete(token);
    return null;
  }
  return publicUser(row, session.role);
}

function requireRole(user, role) {
  if (!user) throw httpError(401, "Please sign in to continue.");
  if (user.role !== role) throw httpError(403, "You are not authorized to perform this action.");
  return user;
}

function enforceSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw httpError(403, "Request origin is not allowed.");
  }
  if (parsedOrigin.host.toLowerCase() !== (request.headers.host || "").toLowerCase()) {
    throw httpError(403, "Request origin is not allowed.");
  }
}

function revokeSessions(sessions, userId) {
  for (const [token, session] of sessions) {
    if (session.id === userId) sessions.delete(token);
  }
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function text(value, field, maxLength, required = false) {
  if (typeof value !== "string") {
    if (required) throw httpError(400, `${field} is required.`);
    return "";
  }
  const result = value.trim();
  if (required && !result) throw httpError(400, `${field} is required.`);
  if (result.length > maxLength) throw httpError(400, `${field} is too long.`);
  return result;
}

function boundedInteger(value, field, minimum, maximum, required = false) {
  if (value === "" || value === null || value === undefined) {
    if (required) throw httpError(400, `${field} is required.`);
    return null;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw httpError(400, `${field} must be a whole number between ${minimum} and ${maximum}.`);
  }
  return number;
}

function validatePhoto(value) {
  if (typeof value !== "string") throw httpError(400, "A recent photograph is required.");
  const match = value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw httpError(400, "Use a JPEG, PNG, or WebP photograph.");
  const photoBytes = Buffer.from(match[2], "base64");
  if (photoBytes.length === 0 || photoBytes.length > MAX_PHOTO_BYTES) {
    throw httpError(400, "Choose an image smaller than 2 MB.");
  }
  const validSignature = match[1] === "png"
    ? photoBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : match[1] === "jpeg"
      ? photoBytes[0] === 255 && photoBytes[1] === 216 && photoBytes[2] === 255
      : photoBytes.toString("ascii", 0, 4) === "RIFF" && photoBytes.toString("ascii", 8, 12) === "WEBP";
  if (!validSignature) throw httpError(400, "The selected file is not a valid image of the specified type.");
  return value;
}

function newCaseId(db) {
  const year = new Date().getFullYear();
  const prefix = `FH-${year}-`;
  const existing = db.prepare(`
    SELECT case_id FROM cases
    WHERE case_id LIKE ?
  `).all(`${prefix}%`);
  const usedNumbers = new Set(existing.map(row => {
    const match = row.case_id.match(/^FH-\d{4}-(\d+)$/);
    return match ? Number(match[1]) : 0;
  }));

  for (let number = 1; number <= 999; number += 1) {
    if (!usedNumbers.has(number)) return `${prefix}${String(number).padStart(3, "0")}`;
  }
  throw httpError(409, "The maximum number of cases for this year has been reached.");
}

function writeAudit(db, actorType, actorId, action, entityType, entityId, details, timestamp) {
  db.prepare(`
    INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(actorType, actorId, action, entityType, entityId, JSON.stringify(details), timestamp);
}

function writeHistory(db, options) {
  db.prepare(`
    INSERT INTO case_status_history
      (case_id, status, remarks, actor_type, actor_id, officer_id, citizen_id,
       officer_name, officer_police_id, police_station, created_at)
    VALUES
      (@caseId, @status, @remarks, @actorType, @actorId, @officerId, @citizenId,
       @officerName, @officerPoliceId, @policeStation, @createdAt)
  `).run(options);
}

function writeNotification(db, citizenId, caseId, status, message, timestamp) {
  db.prepare(`
    INSERT INTO notifications (citizen_id, case_id, message, status, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(citizenId, caseId, message, status, timestamp);
}

function createMissingCase(db, citizen, body) {
  const name = text(body.name, "Person's name", 100, true);
  const age = boundedInteger(body.age, "Age", 0, 120, true);
  const height = boundedInteger(body.height, "Height", 30, 250);
  const weight = boundedInteger(body.weight, "Weight", 1, 300);
  const gender = text(body.gender, "Gender", 40);
  if (gender && !["Female", "Male", "Other / Not known"].includes(gender)) {
    throw httpError(400, "Choose a valid gender option.");
  }
  const lastSeenDate = text(body.date, "Last-seen date", 10, true);
  if (!validDate(lastSeenDate)) throw httpError(400, "Enter a valid last-seen date.");
  const lastSeenTime = text(body.time, "Last-seen time", 5);
  if (lastSeenTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(lastSeenTime)) {
    throw httpError(400, "Enter a valid last-seen time.");
  }
  const location = text(body.location, "Last-seen location", 250, true);
  const reporterRelation = text(body.relation, "Relationship", 80);
  const policeStation = text(body.station, "Police station", 120);
  const complaintReference = text(body.complaint, "Complaint reference", 100);
  const policeNotes = text(body.policeNotes, "Police notes", 2000);
  const image = validatePhoto(body.photo);
  const id = crypto.randomUUID();
  const caseId = newCaseId(db);
  const now = new Date().toISOString();
  const status = "Report Submitted";
  const create = db.transaction(() => {
    db.prepare(`
      INSERT INTO missing_persons
        (id, citizen_id, name, age, gender, height, weight, build, identification_marks,
         languages, photo, last_seen_date, last_seen_time, location, clothing, belongings,
         circumstances, reporter_name, reporter_relation, reporter_phone, reporter_email,
         police_station_contacted, complaint_reference, police_notes, created_at)
      VALUES
        (@id, @citizenId, @name, @age, @gender, @height, @weight, @build, @marks,
         @languages, @photo, @date, @time, @location, @clothing, @belongings,
         @circumstances, @reporterName, @relation, @reporterPhone, @reporterEmail,
         @station, @complaint, @policeNotes, @createdAt)
    `).run({
      id,
      citizenId: citizen.id,
      name,
      age,
      gender,
      height,
      weight,
      build: text(body.build, "Build", 120),
      marks: text(body.marks, "Identification marks", 250),
      languages: text(body.languages, "Languages", 150),
      photo: image,
      date: lastSeenDate,
      time: lastSeenTime,
      location,
      clothing: text(body.clothing, "Clothing", 250),
      belongings: text(body.belongings, "Belongings", 250),
      circumstances: text(body.circumstances, "Circumstances", 2000),
      reporterName: citizen.name,
      relation: reporterRelation,
      reporterPhone: citizen.phone,
      reporterEmail: citizen.email,
      station: policeStation,
      complaint: complaintReference,
      policeNotes,
      createdAt: now
    });
    db.prepare(`
      INSERT INTO cases
        (id, case_id, missing_person_id, citizen_id, current_status, current_remarks, verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'Report submitted and awaiting police verification.', 0, ?, ?)
    `).run(crypto.randomUUID(), caseId, id, citizen.id, status, now, now);
    const caseRecord = db.prepare("SELECT id FROM cases WHERE case_id = ?").get(caseId);
    writeHistory(db, {
      caseId: caseRecord.id,
      status,
      remarks: "Report submitted and awaiting police verification.",
      actorType: "citizen",
      actorId: citizen.id,
      officerId: null,
      citizenId: citizen.id,
      officerName: "",
      officerPoliceId: "",
      policeStation: "",
      createdAt: now
    });
    writeNotification(db, citizen.id, caseRecord.id, status, `Case ${caseId} was submitted and is awaiting police verification.`, now);
    writeAudit(db, "citizen", citizen.id, "case.created", "case", caseRecord.id, { caseId }, now);
  });
  try {
    create();
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") throw httpError(401, "Your account could not be verified. Please sign in again.");
    throw error;
  }
  return { caseId };
}

const CASE_SELECT = `
  SELECT cases.id AS internal_id, cases.case_id, cases.missing_person_id,
    cases.citizen_id, cases.assigned_officer_id, cases.assigned_station,
    cases.current_status, cases.current_remarks, cases.verified, cases.created_at, cases.updated_at,
    missing_persons.name, missing_persons.age, missing_persons.gender,
    missing_persons.height, missing_persons.weight, missing_persons.build,
    missing_persons.identification_marks, missing_persons.languages, missing_persons.photo,
    missing_persons.last_seen_date, missing_persons.last_seen_time, missing_persons.location,
    missing_persons.clothing, missing_persons.belongings, missing_persons.circumstances,
    missing_persons.reporter_name, missing_persons.reporter_relation,
    missing_persons.reporter_phone, missing_persons.reporter_email,
    missing_persons.police_station_contacted, missing_persons.complaint_reference,
    missing_persons.police_notes, citizens.name AS citizen_name,
    police_officers.name AS assigned_officer_name,
    police_officers.police_id AS assigned_police_id
  FROM cases
  JOIN missing_persons ON missing_persons.id = cases.missing_person_id
  JOIN citizens ON citizens.id = cases.citizen_id
  LEFT JOIN police_officers ON police_officers.id = cases.assigned_officer_id
`;

function caseHistory(db, internalId) {
  return db.prepare(`
    SELECT history.status, history.remarks, history.actor_type, history.created_at,
      history.officer_name, history.officer_police_id, history.police_station,
      citizens.name AS citizen_name
    FROM case_status_history AS history
    LEFT JOIN citizens ON citizens.id = history.citizen_id
    WHERE history.case_id = ?
    ORDER BY history.created_at ASC, history.id ASC
  `).all(internalId).map(entry => ({
    status: entry.status,
    remarks: entry.remarks,
    actorType: entry.actor_type,
    actorName: entry.actor_type === "police" ? entry.officer_name : (entry.citizen_name || "Citizen"),
    policeId: entry.officer_police_id,
    policeStation: entry.police_station,
    createdAt: entry.created_at
  }));
}

function serializeCase(db, row, role) {
  const fullHistory = caseHistory(db, row.internal_id);
  const citizenHistory = fullHistory.filter(entry => !["Person Found", "Case Closed"].includes(entry.status));
  const restrictedStatus = ["Person Found", "Case Closed"].includes(row.current_status);
  const visibleCitizenStatus = citizenHistory.length ? citizenHistory[citizenHistory.length - 1].status : "Report Submitted";
  const result = {
    caseId: row.case_id,
    missingPersonId: row.missing_person_id,
    citizenId: row.citizen_id,
    personName: row.name,
    age: row.age,
    gender: row.gender,
    height: row.height,
    weight: row.weight,
    build: row.build,
    identificationMarks: row.identification_marks,
    languages: row.languages,
    photo: row.photo,
    lastSeenDate: row.last_seen_date,
    lastSeenTime: row.last_seen_time,
    location: row.location,
    clothing: row.clothing,
    belongings: row.belongings,
    circumstances: row.circumstances,
    reporterName: row.reporter_name,
    reporterRelation: row.reporter_relation,
    currentStatus: role === "police" ? row.current_status : (restrictedStatus ? visibleCitizenStatus : row.current_status),
    currentRemarks: role === "police" ? row.current_remarks : (restrictedStatus ? "Your report remains under police handling. Contact the assigned police station for assistance." : row.current_remarks),
    verified: Boolean(row.verified),
    assignedStation: row.assigned_station,
    assignedOfficer: row.assigned_officer_id ? {
      name: row.assigned_officer_name,
      policeId: row.assigned_police_id
    } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    history: role === "police" ? fullHistory : citizenHistory
  };
  if (role === "police") {
    result.citizenName = row.citizen_name;
    result.reporterPhone = row.reporter_phone;
    result.reporterEmail = row.reporter_email;
    result.policeStationContacted = row.police_station_contacted;
    result.complaintReference = row.complaint_reference;
    result.policeNotes = row.police_notes;
  }
  return result;
}

function findCases(db, user, query) {
  const where = [];
  const values = [];
  if (user.role === "citizen") {
    where.push("cases.citizen_id = ?");
    values.push(user.id);
    if (query.caseId) {
      where.push("cases.case_id = ?");
      values.push(query.caseId);
    }
  } else if (query.search) {
    where.push("(instr(lower(cases.case_id), lower(?)) > 0 OR instr(lower(missing_persons.name), lower(?)) > 0 OR instr(lower(missing_persons.location), lower(?)) > 0)");
    values.push(query.search, query.search, query.search);
  }
  if (user.role === "police" && query.status) {
    where.push("cases.current_status = ?");
    values.push(query.status);
  }
  const sql = `${CASE_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY cases.updated_at DESC`;
  return db.prepare(sql).all(...values).map(row => serializeCase(db, row, user.role));
}

function getCaseRow(db, caseId) {
  return db.prepare(`${CASE_SELECT} WHERE cases.case_id = ?`).get(caseId);
}

function listPublicCases(db) {
  return db.prepare(`${CASE_SELECT} WHERE cases.verified = 1 AND cases.current_status NOT IN ('Person Found', 'Case Closed') ORDER BY cases.updated_at DESC`)
    .all().map(row => ({
      caseId: row.case_id,
      personName: row.name,
      age: row.age,
      gender: row.gender,
      photo: row.photo,
      location: row.location,
      currentStatus: row.current_status,
      verified: true,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
}

function listRecentClosedPublicCases(db) {
  return db.prepare(`${CASE_SELECT} WHERE cases.verified = 1 AND cases.current_status = 'Case Closed' ORDER BY cases.updated_at DESC LIMIT 10`)
    .all().map(row => ({
      caseId: row.case_id,
      personName: row.name,
      age: row.age,
      gender: row.gender,
      location: row.location,
      createdAt: row.created_at,
      closedAt: row.updated_at
    }));
}

function notifyStatusChange(db, row, status, remarks, officer, timestamp) {
  if (!["Person Found", "Case Closed"].includes(status)) {
    const message = remarks
      ? `Case ${row.case_id} status changed to ${status}. Police update: ${remarks}`
      : `Case ${row.case_id} status changed to ${status}.`;
    writeNotification(db, row.citizen_id, row.internal_id, status, message, timestamp);
  }
  writeHistory(db, {
    caseId: row.internal_id,
    status,
    remarks,
    actorType: "police",
    actorId: officer.id,
    officerId: officer.id,
    citizenId: null,
    officerName: officer.name,
    officerPoliceId: officer.policeId,
    policeStation: officer.station,
    createdAt: timestamp
  });
  writeAudit(db, "police", officer.id, "case.status_updated", "case", row.internal_id, {
    caseId: row.case_id,
    status,
    remarks
  }, timestamp);
}

function verifyCase(db, caseId, officer) {
  const existing = getCaseRow(db, caseId);
  if (!existing) throw httpError(404, "Case not found.");
  if (existing.verified) throw httpError(409, "This case has already been verified.");
  const timestamp = new Date().toISOString();
  const update = db.transaction(() => {
    db.prepare(`
      UPDATE cases
      SET verified = 1, current_status = 'Under Verification',
        current_remarks = 'Report verified and assigned for investigation.',
        assigned_officer_id = ?, assigned_station = ?, updated_at = ?
      WHERE id = ?
    `).run(officer.id, officer.station, timestamp, existing.internal_id);
    const row = getCaseRow(db, caseId);
    notifyStatusChange(db, row, "Under Verification", "Report verified and assigned for investigation.", officer, timestamp);
    return row;
  });
  update();
  return serializeCase(db, getCaseRow(db, caseId), "police");
}

function updateCaseStatus(db, caseId, officer, body) {
  const status = text(body.status, "Status", 40, true);
  if (!CASE_STATUSES.includes(status)) throw httpError(400, "Choose a valid case status.");
  const remarks = text(body.remarks, "Investigation remarks", 2000);
  const existing = getCaseRow(db, caseId);
  if (!existing) throw httpError(404, "Case not found.");
  if (!existing.verified) throw httpError(409, "Verify the report before updating its case status.");
  if (existing.current_status === "Case Closed") throw httpError(409, "This case is already closed.");
  if (status === "Case Closed" && existing.current_status !== "Person Found") {
    throw httpError(409, "Mark the person as found and review the case before closing it.");
  }
  if (status === "Case Closed" && !remarks) {
    throw httpError(400, "Enter the police closure remarks before closing this case.");
  }
  const timestamp = new Date().toISOString();
  const update = db.transaction(() => {
    db.prepare(`
      UPDATE cases
      SET current_status = ?, current_remarks = ?, assigned_officer_id = ?, assigned_station = ?, updated_at = ?
      WHERE id = ?
    `).run(status, remarks, officer.id, officer.station, timestamp, existing.internal_id);
    const row = getCaseRow(db, caseId);
    notifyStatusChange(db, row, status, remarks, officer, timestamp);
    return row;
  });
  update();
  return serializeCase(db, getCaseRow(db, caseId), "police");
}

function buildServer(db) {
  if (!db) throw new Error("A database connection is required.");
  const sessions = new Map();

  async function handleApi(request, response, pathname) {
    const method = request.method;
    if (pathname === "/api/session" && method === "GET") {
      const user = getSessionUser(request, db, sessions);
      return sendJson(response, 200, { ok: true, user });
    }
    if (pathname === "/api/public/reports" && method === "GET") {
      return sendJson(response, 200, { ok: true, reports: listPublicCases(db) });
    }
    if (pathname === "/api/public/closed-reports" && method === "GET") {
      return sendJson(response, 200, { ok: true, reports: listRecentClosedPublicCases(db) });
    }

    if (pathname === "/api/citizens/register" && method === "POST") {
      const body = await readJson(request);
      enforceLimit(request.socket.remoteAddress || "unknown", 10, 15 * 60 * 1000, "Too many registration attempts. Try again later.");
      const name = text(body.name, "Name", 80, true);
      const email = normalizeEmail(body.email);
      const phone = normalizePhone(body.phone);
      if (!validEmail(email) || !validPhone(phone)) {
        throw httpError(400, "Enter a valid email and phone number in international format (for example, +919876543210).");
      }
      if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
        throw httpError(400, "Password must be between 8 and 128 characters.");
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(body.password, salt);
      const user = { id: crypto.randomUUID(), name, email, phone, salt, passwordHash, createdAt: new Date().toISOString() };
      try {
        db.prepare(`
          INSERT INTO citizens (id, name, email, phone, password_salt, password_hash, created_at)
          VALUES (@id, @name, @email, @phone, @salt, @passwordHash, @createdAt)
        `).run(user);
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          throw httpError(409, "An account already exists with this email or phone number.");
        }
        throw error;
      }
      return sendJson(response, 201, { ok: true, user: publicUser(user, "citizen") });
    }

    if (pathname === "/api/citizens/login" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const ip = request.socket.remoteAddress || "unknown";
      enforceLimit(`${ip}:${email}`, 10, 15 * 60 * 1000, "Too many login attempts. Try again later.");
      enforceLimit(ip, 30, 15 * 60 * 1000, "Too many login attempts from this connection. Try again later.");
      const user = db.prepare("SELECT id, name, email, phone, password_salt, password_hash FROM citizens WHERE email = ?").get(email);
      const valid = user && typeof body.password === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.password, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Email or password is incorrect.");
      const result = publicUser(user, "citizen");
      createSession(response, sessions, result);
      return sendJson(response, 200, { ok: true, user: result });
    }

    if (pathname === "/api/police/login" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const policeId = typeof body.policeId === "string" ? body.policeId.trim().toUpperCase() : "";
      const ip = request.socket.remoteAddress || "unknown";
      enforceLimit(`${ip}:${email}:police`, 10, 15 * 60 * 1000, "Too many login attempts. Try again later.");
      enforceLimit(ip, 30, 15 * 60 * 1000, "Too many login attempts from this connection. Try again later.");
      const user = db.prepare(`
        SELECT id, police_id, name, email, station, password_salt, password_hash
        FROM police_officers WHERE email = ? AND police_id = ? AND active = 1
      `).get(email, policeId);
      const valid = user && typeof body.password === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.password, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Police email, ID, or password is incorrect.");
      const result = publicUser(user, "police");
      createSession(response, sessions, result);
      return sendJson(response, 200, { ok: true, user: result });
    }

    if ((pathname === "/api/citizens/change-password" || pathname === "/api/police/change-password") && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const ip = request.socket.remoteAddress || "unknown";
      enforceLimit(`${ip}:${email}:password-change`, 10, 15 * 60 * 1000, "Too many password-change attempts. Try again later.");
      enforceLimit(ip, 30, 15 * 60 * 1000, "Too many requests from this connection. Try again later.");
      if (typeof body.newPassword !== "string" || body.newPassword.length < 8 || body.newPassword.length > 128) {
        throw httpError(400, "Password must be between 8 and 128 characters.");
      }
      let user;
      if (pathname === "/api/citizens/change-password") {
        user = db.prepare("SELECT id, password_salt, password_hash FROM citizens WHERE email = ?").get(email);
      } else {
        const policeId = typeof body.policeId === "string" ? body.policeId.trim().toUpperCase() : "";
        user = db.prepare(`
          SELECT id, password_salt, password_hash FROM police_officers
          WHERE email = ? AND police_id = ? AND active = 1
        `).get(email, policeId);
      }
      const valid = user && typeof body.currentPassword === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.currentPassword, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Account details or current password are incorrect.");
      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(body.newPassword, salt);
      const table = pathname === "/api/citizens/change-password" ? "citizens" : "police_officers";
      db.prepare(`UPDATE ${table} SET password_salt = ?, password_hash = ? WHERE id = ?`).run(salt, passwordHash, user.id);
      revokeSessions(sessions, user.id);
      return sendJson(response, 200, { ok: true });
    }

    if (pathname.startsWith("/api/") && !["GET", "POST"].includes(method)) {
      return sendJson(response, 405, { error: "Method not allowed." });
    }

    const user = getSessionUser(request, db, sessions);
    if (!user) throw httpError(401, "Please sign in to continue.");
    enforceSameOrigin(request);

    if (pathname === "/api/logout" && method === "POST") {
      await readJson(request);
      const token = getCookie(request, COOKIE_NAME);
      sessions.delete(token);
      clearSessionCookie(response);
      return sendJson(response, 200, { ok: true });
    }

    if (pathname === "/api/cases" && method === "POST") {
      requireRole(user, "citizen");
      const body = await readJson(request);
      const created = createMissingCase(db, user, body);
      return sendJson(response, 201, { ok: true, ...created });
    }

    if (pathname === "/api/cases" && method === "GET") {
      const query = new URL(request.url, "http://localhost").searchParams;
      const caseId = text(query.get("caseId") || "", "Case ID", 40);
      const search = text(query.get("q") || "", "Search", 120);
      const status = text(query.get("status") || "", "Status", 40);
      if (status && !CASE_STATUSES.includes(status)) throw httpError(400, "Choose a valid case status.");
      const cases = findCases(db, user, { caseId, search, status });
      return sendJson(response, 200, { ok: true, cases });
    }

    if (pathname === "/api/notifications" && method === "GET") {
      requireRole(user, "citizen");
      const notifications = db.prepare(`
        SELECT notifications.id, cases.case_id AS caseId, notifications.message,
          notifications.status, notifications.created_at AS createdAt, notifications.read_at AS readAt
        FROM notifications
        JOIN cases ON cases.id = notifications.case_id
        WHERE notifications.citizen_id = ?
          AND notifications.status NOT IN ('Person Found', 'Case Closed')
        ORDER BY notifications.created_at DESC, notifications.id DESC
        LIMIT 100
      `).all(user.id);
      return sendJson(response, 200, { ok: true, notifications });
    }

    if (pathname === "/api/notifications/read" && method === "POST") {
      requireRole(user, "citizen");
      await readJson(request);
      const now = new Date().toISOString();
      db.prepare("UPDATE notifications SET read_at = ? WHERE citizen_id = ? AND read_at IS NULL").run(now, user.id);
      return sendJson(response, 200, { ok: true });
    }

    const verifyMatch = pathname.match(/^\/api\/cases\/([^/]+)\/verify$/);
    if (verifyMatch && method === "POST") {
      requireRole(user, "police");
      await readJson(request);
      const caseId = decodeURIComponent(verifyMatch[1]);
      return sendJson(response, 200, { ok: true, case: verifyCase(db, caseId, user) });
    }

    const statusMatch = pathname.match(/^\/api\/cases\/([^/]+)\/status$/);
    if (statusMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const caseId = decodeURIComponent(statusMatch[1]);
      return sendJson(response, 200, { ok: true, case: updateCaseStatus(db, caseId, user, body) });
    }

    return sendJson(response, 404, { error: "Endpoint not found." });
  }

  return http.createServer(async (request, response) => {
    try {
      cleanupExpiredState(sessions);
      const pathname = new URL(request.url, "http://localhost").pathname;
      if (pathname.startsWith("/api/")) return await handleApi(request, response, pathname);
      const asset = STATIC_FILES[pathname];
      if (!asset || (request.method !== "GET" && request.method !== "HEAD")) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return response.end("Not found");
      }
      const contents = await fsp.readFile(path.join(ROOT, asset[0]));
      response.writeHead(200, {
        "Content-Type": asset[1],
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin"
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      if (error.status) return sendJson(response, error.status, { error: error.message });
      console.error("Request failed:", error.message);
      if (!response.headersSent) sendJson(response, 500, { error: "The server could not complete the request." });
      else response.destroy();
    }
  });
}

async function startServer() {
  const db = await initializeDatabase();
  const server = buildServer(db);
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`FindHope is running at http://localhost:${port}`));
  return server;
}

if (require.main === module) {
  startServer().catch(error => {
    console.error("Unable to start FindHope:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  buildServer,
  initializeDatabase
};
