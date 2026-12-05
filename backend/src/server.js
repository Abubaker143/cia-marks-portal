import "dotenv/config";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import express from "express";
import pg from "pg";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3000);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const programs = new Set(["B.Sc. Computer Science", "MCA"]);
const sessions = new Map();
const loginAttempts = new Map();
const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const sessionCookieName = "cia_session";
function createAccount(username, password) {
  const salt = randomBytes(16);
  return {
    username: username || "",
    salt,
    passwordHash: password ? scryptSync(password, salt, 64) : null,
  };
}

const accounts = {
  staff: createAccount(process.env.CIA_LOGIN_USERNAME, process.env.CIA_LOGIN_PASSWORD),
  correction: createAccount(
    process.env.CIA_CORRECTION_USERNAME,
    process.env.CIA_CORRECTION_PASSWORD,
  ),
};
const markFields = [
  "assignment1",
  "assignment2",
  "cia1",
  "cia2",
  "cia3",
  "modelTheory",
  "attendance",
];
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json({ limit: "100kb" }));

function fail(res, status, message) {
  return res.status(status).json({ error: message });
}

function getSession(req) {
  const cookie = (req.get("cookie") || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookieName}=`));
  const token = cookie?.slice(sessionCookieName.length + 1);
  const session = token ? sessions.get(token) : null;
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function setSessionCookie(res, token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`,
  );
}

function validClass(program, year, semester) {
  return (
    programs.has(program) &&
    Number.isInteger(year) &&
    year >= 1 &&
    year <= (program === "MCA" ? 2 : 3) &&
    Number.isInteger(semester) &&
    [year * 2 - 1, year * 2].includes(semester)
  );
}

function maxMarksFor() {
  return {
    assignment: 5,
    assignmentScore: 5,
    cia: 25,
    ciaScore: 5,
    modelTheory: 75,
    modelTheoryScore: 10,
    attendance: 5,
  };
}

function validateMark(key, value, maxMarks) {
  if (!markFields.includes(key)) return false;
  if (value === null) return true;
  const maximum = key.startsWith("cia")
    ? maxMarks.cia
    : key.startsWith("assignment")
      ? maxMarks.assignment
      : maxMarks[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum;
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.portalSession || !roles.includes(req.portalSession.role)) {
      return fail(res, 403, "This action requires an authorized staff login.");
    }
    next();
  };
}

app.get("/api/health", async (_req, res) => {
  if (!process.env.DATABASE_URL) {
    return fail(
      res,
      503,
      "PostgreSQL is not configured. Set DATABASE_URL in backend\\.env and apply backend\\schema.sql.",
    );
  }
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    fail(res, 503, "Database is unavailable. Check DATABASE_URL and PostgreSQL.");
  }
});

app.get("/api/auth/session", (req, res) => {
  const session = getSession(req);
  res.json(
    session
      ? { authenticated: true, username: session.username, role: session.role }
      : { authenticated: false },
  );
});

app.post("/api/auth/login", (req, res) => {
  const requestedRole = req.body?.role === "correction" ? "correction" : "staff";
  const account = accounts[requestedRole];
  if (!account.username || !account.passwordHash) {
    return fail(res, 503, `${requestedRole === "staff" ? "Staff" : "Correction"} login is not configured in backend\\.env.`);
  }

  const ip = req.ip || "unknown";
  const now = Date.now();
  const attempt = loginAttempts.get(ip);
  if (attempt && attempt.resetAt > now && attempt.count >= 5) {
    return fail(res, 429, "Too many login attempts. Try again in 15 minutes.");
  }
  if (!attempt || attempt.resetAt <= now) {
    loginAttempts.set(ip, { count: 0, resetAt: now + 15 * 60 * 1000 });
  }

  const { username, password } = req.body || {};
  const suppliedUsername = typeof username === "string" ? username : "";
  const suppliedPassword =
    typeof password === "string" && password.length <= 128 ? password : "";
  const usernameBytes = Buffer.from(suppliedUsername);
  const expectedUsernameBytes = Buffer.from(account.username);
  const usernameMatches =
    usernameBytes.length === expectedUsernameBytes.length &&
    timingSafeEqual(usernameBytes, expectedUsernameBytes);
  const passwordMatches = timingSafeEqual(
    scryptSync(suppliedPassword, account.salt, 64),
    account.passwordHash,
  );

  if (!usernameMatches || !passwordMatches || !suppliedPassword) {
    const currentAttempt = loginAttempts.get(ip);
    currentAttempt.count += 1;
    return fail(res, 401, "Username or password is incorrect.");
  }

  loginAttempts.delete(ip);
  const token = randomBytes(32).toString("base64url");
  sessions.set(token, {
    username: account.username,
    role: requestedRole,
    expiresAt: now + sessionLifetimeMs,
  });
  setSessionCookie(res, token, sessionLifetimeMs / 1000);
  res.json({ authenticated: true, username: account.username, role: requestedRole });
});

app.post("/api/auth/logout", (req, res) => {
  const session = getSession(req);
  if (session) sessions.delete(session.token);
  setSessionCookie(res, "", 0);
  res.json({ authenticated: false });
});

app.use("/api", (req, res, next) => {
  const session = getSession(req);
  req.portalSession = session;
  if (req.method !== "GET" && !session) {
    return fail(res, 401, "Please log in to edit the CIA portal.");
  }
  next();
});

app.get("/api/courses", async (req, res, next) => {
  const program = req.query.program;
  const semester = Number(req.query.semester);
  if (!programs.has(program) || !Number.isInteger(semester) || semester < 1 || semester > 6) {
    return fail(res, 400, "A valid program and semester are required.");
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, program, semester, code, title, is_self_learning, max_marks
       FROM courses
      WHERE program = $1 AND semester = $2
       ORDER BY id`,
      [program, semester],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get("/api/semester-status", async (req, res, next) => {
  const { program } = req.query;
  const year = Number(req.query.year);
  const semester = Number(req.query.semester);
  if (!validClass(program, year, semester)) {
    return fail(res, 400, "A valid program, year, and semester are required.");
  }
  try {
    const { rows } = await pool.query(
      `SELECT finalized_at, finalized_by
       FROM semester_finalizations
       WHERE program = $1 AND study_year = $2 AND semester = $3`,
      [program, year, semester],
    );
    res.json({
      finalized: rows.length > 0,
      finalizedAt: rows[0]?.finalized_at || null,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/courses", requireRole("staff"), async (req, res, next) => {
  const { program, semester, code, title, isSelfLearning } = req.body;
  const semesterNumber = Number(semester);
  if (
    !programs.has(program) ||
    !Number.isInteger(semesterNumber) ||
    semesterNumber < 1 ||
    semesterNumber > (program === "MCA" ? 4 : 6) ||
    typeof code !== "string" ||
    !code.trim() ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof isSelfLearning !== "boolean"
  ) {
    return fail(res, 400, "Valid program, semester, course code, title, and course type are required.");
  }
  const maxMarks = maxMarksFor();

  try {
    const { rows } = await pool.query(
      `INSERT INTO courses (program, semester, code, title, is_self_learning, max_marks)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, program, semester, code, title, is_self_learning, max_marks`,
      [program, semesterNumber, code.trim(), title.trim(), isSelfLearning, maxMarks],
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return fail(res, 409, "That course code already exists for this semester.");
    next(error);
  }
});

app.get("/api/summary", async (req, res, next) => {
  const { program } = req.query;
  const year = Number(req.query.year);
  const semester = Number(req.query.semester);
  if (!validClass(program, year, semester)) {
    return fail(res, 400, "A valid program, year, and semester are required.");
  }
  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.register_number, s.name,
         COALESCE(SUM(
           CASE WHEN c.id IS NULL OR c.is_self_learning THEN 0::NUMERIC
           ELSE
             (COALESCE((cm.marks->>'assignment1')::NUMERIC, 0) +
              COALESCE((cm.marks->>'assignment2')::NUMERIC, 0)) / 2 +
             ((COALESCE((cm.marks->>'cia1')::NUMERIC, 0) +
              COALESCE((cm.marks->>'cia2')::NUMERIC, 0) +
              COALESCE((cm.marks->>'cia3')::NUMERIC, 0) -
              LEAST(
                COALESCE((cm.marks->>'cia1')::NUMERIC, 0),
                COALESCE((cm.marks->>'cia2')::NUMERIC, 0),
                COALESCE((cm.marks->>'cia3')::NUMERIC, 0)
              )) / 2 / 25) * 5 +
             (COALESCE((cm.marks->>'modelTheory')::NUMERIC, 0) / 75) * 10 +
             COALESCE((cm.marks->>'attendance')::NUMERIC, 0)
           END
         ), 0) AS overall_total,
         COALESCE(SUM(
           CASE WHEN c.id IS NULL OR c.is_self_learning THEN 0::NUMERIC
           ELSE
             COALESCE((c.max_marks->>'assignmentScore')::NUMERIC, 0) +
             COALESCE((c.max_marks->>'ciaScore')::NUMERIC, 0) +
             COALESCE((c.max_marks->>'modelTheoryScore')::NUMERIC, 0) +
             COALESCE((c.max_marks->>'attendance')::NUMERIC, 0)
           END
         ), 0) AS maximum_total,
         COUNT(c.id) FILTER (WHERE NOT COALESCE(c.is_self_learning, FALSE)) AS included_courses
       FROM students s
       LEFT JOIN courses c ON c.program = s.program AND c.semester = $3
       LEFT JOIN course_marks cm ON cm.course_id = c.id AND cm.student_id = s.id
       WHERE s.program = $1 AND s.study_year = $2
       GROUP BY s.id
       ORDER BY s.register_number`,
      [program, year, semester],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get("/api/students", async (req, res, next) => {
  const { program } = req.query;
  const year = Number(req.query.year);
  const semester = Number(req.query.semester);
  if (!validClass(program, year, semester)) {
    return fail(res, 400, "A valid program, year, and semester are required.");
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, register_number, name, program, study_year
       FROM students WHERE program = $1 AND study_year = $2
       ORDER BY register_number`,
      [program, year],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

app.post("/api/students", requireRole("staff"), async (req, res, next) => {
  const { registerNumber, name, program } = req.body;
  const year = Number(req.body.year);
  const semester = Number(req.body.semester);
  if (
    !validClass(program, year, semester) ||
    typeof registerNumber !== "string" ||
    !registerNumber.trim() ||
    registerNumber.length > 40 ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 120
  ) {
    return fail(res, 400, "Enter a valid register number, name, program, year, and semester.");
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO students (register_number, name, program, study_year)
       VALUES ($1, $2, $3, $4)
       RETURNING id, register_number, name, program, study_year`,
      [registerNumber.trim(), name.trim(), program, year],
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") return fail(res, 409, "That register number already exists.");
    next(error);
  }
});

app.post("/api/students/import", requireRole("staff"), async (req, res, next) => {
  const { program, students: inputStudents } = req.body;
  const year = Number(req.body.year);
  const semester = Number(req.body.semester);
  if (
    !validClass(program, year, semester) ||
    !Array.isArray(inputStudents) ||
    inputStudents.length === 0 ||
    inputStudents.length > 500
  ) {
    return fail(res, 400, "Choose a valid class and provide between 1 and 500 students.");
  }

  const students = [];
  const numbers = new Set();
  for (const student of inputStudents) {
    if (
      !student ||
      typeof student.registerNumber !== "string" ||
      !student.registerNumber.trim() ||
      student.registerNumber.length > 40 ||
      typeof student.name !== "string" ||
      !student.name.trim() ||
      student.name.length > 120
    ) {
      return fail(res, 400, "Each row must contain a valid student name and register number.");
    }
    const registerNumber = student.registerNumber.trim();
    if (numbers.has(registerNumber)) {
      return fail(res, 409, `Duplicate register number in pasted roster: ${registerNumber}.`);
    }
    numbers.add(registerNumber);
    students.push({ registerNumber, name: student.name.trim() });
  }

  const registerNumbers = students.map((student) => student.registerNumber);
  const names = students.map((student) => student.name);
  try {
    const existing = await pool.query(
      `SELECT register_number FROM students WHERE register_number = ANY($1::TEXT[])`,
      [registerNumbers],
    );
    if (existing.rowCount) {
      const duplicates = existing.rows.map((row) => row.register_number).join(", ");
      return fail(res, 409, `These register numbers are already in the roster: ${duplicates}.`);
    }
    const { rows } = await pool.query(
      `INSERT INTO students (register_number, name, program, study_year)
       SELECT source.register_number, source.name, $3, $4
       FROM UNNEST($1::TEXT[], $2::TEXT[]) AS source(register_number, name)
       RETURNING id, register_number, name, program, study_year`,
      [registerNumbers, names, program, year],
    );
    res.status(201).json({ imported: rows.length, students: rows });
  } catch (error) {
    if (error.code === "23505") return fail(res, 409, "A register number already exists in the roster.");
    next(error);
  }
});

app.get("/api/courses/:courseId/marks", async (req, res, next) => {
  const courseId = Number(req.params.courseId);
  if (!Number.isSafeInteger(courseId) || courseId < 1) return fail(res, 400, "Invalid course.");
  try {
    const result = await pool.query(
      `SELECT s.id, s.register_number, s.name, COALESCE(cm.marks, '{}'::JSONB) AS marks
       FROM courses c
       JOIN students s ON s.program = c.program AND s.study_year = ((c.semester + 1) / 2)
       LEFT JOIN course_marks cm ON cm.course_id = c.id AND cm.student_id = s.id
       WHERE c.id = $1
       ORDER BY s.register_number`,
      [courseId],
    );
    const course = await pool.query("SELECT id FROM courses WHERE id = $1", [courseId]);
    if (!course.rowCount) return fail(res, 404, "Course not found.");
    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});

app.post("/api/semester/save", requireRole("staff", "correction"), async (req, res, next) => {
  const { program, entries } = req.body || {};
  const year = Number(req.body?.year);
  const semester = Number(req.body?.semester);
  const courseId = Number(req.body?.courseId);
  const finalize = req.body?.finalize;
  const role = req.portalSession.role;
  if (
    !validClass(program, year, semester) ||
    !Number.isSafeInteger(courseId) ||
    courseId < 1 ||
    !Array.isArray(entries) ||
    entries.length < 1 ||
    entries.length > 500 ||
    typeof finalize !== "boolean"
  ) {
    return fail(res, 400, "A valid class, subject, and complete marks sheet are required.");
  }
  if (role === "correction" && !finalize) {
    return fail(res, 400, "Correction changes must be saved and locked together.");
  }

  const client = await pool.connect();
  let inTransaction = false;
  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1), $2::INTEGER)",
      [program, year * 10 + semester],
    );

    const courseResult = await client.query(
      `SELECT max_marks FROM courses
       WHERE id = $1 AND program = $2 AND semester = $3`,
      [courseId, program, semester],
    );
    if (!courseResult.rowCount) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return fail(res, 404, "Subject not found for this semester.");
    }

    const finalizationResult = await client.query(
      `SELECT finalized_at FROM semester_finalizations
       WHERE program = $1 AND study_year = $2 AND semester = $3
       FOR UPDATE`,
      [program, year, semester],
    );
    const isFinalized = finalizationResult.rowCount > 0;
    if ((role === "staff" && isFinalized) || (role === "correction" && !isFinalized)) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return fail(
        res,
        role === "staff" ? 423 : 409,
        role === "staff"
          ? "This semester is finalized. Use Correction Login to make changes."
          : "Correction Login is only available after the semester is finalized.",
      );
    }

    const classStudents = await client.query(
      `SELECT id FROM students
       WHERE program = $1 AND study_year = $2`,
      [program, year],
    );
    const allowedStudentIds = new Set(classStudents.rows.map((row) => String(row.id)));
    const submittedIds = new Set();
    for (const entry of entries) {
      const studentId = String(entry?.studentId ?? "");
      if (
        !allowedStudentIds.has(studentId) ||
        submittedIds.has(studentId) ||
        !entry.marks ||
        typeof entry.marks !== "object" ||
        Array.isArray(entry.marks)
      ) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return fail(res, 400, "The marks sheet has invalid or duplicate student rows.");
      }
      submittedIds.add(studentId);
      for (const [key, value] of Object.entries(entry.marks)) {
        if (!validateMark(key, value, courseResult.rows[0].max_marks)) {
          await client.query("ROLLBACK");
          inTransaction = false;
          return fail(res, 400, "A mark is invalid or exceeds its assessment maximum.");
        }
      }
    }
    if (submittedIds.size !== allowedStudentIds.size) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return fail(res, 400, "The marks sheet must include every student in this class.");
    }

    for (const entry of entries) {
      await client.query(
        `INSERT INTO course_marks (course_id, student_id, marks)
         VALUES ($1, $2, $3::JSONB)
         ON CONFLICT (course_id, student_id)
         DO UPDATE SET marks = course_marks.marks || EXCLUDED.marks, updated_at = NOW()`,
        [courseId, entry.studentId, JSON.stringify(entry.marks)],
      );
    }

    let finalizedAt = finalizationResult.rows[0]?.finalized_at || null;
    if (finalize) {
      if (role === "staff") {
        const { rows: incompleteSubjects } = await client.query(
          `SELECT c.code
           FROM courses c
           CROSS JOIN students s
           LEFT JOIN course_marks cm
             ON cm.course_id = c.id AND cm.student_id = s.id
           WHERE c.program = $1 AND c.semester = $3
             AND s.program = $1 AND s.study_year = $2
           GROUP BY c.id, c.code
           HAVING COUNT(cm.student_id) < COUNT(s.id)
           ORDER BY c.code`,
          [program, year, semester],
        );
        if (incompleteSubjects.length) {
          await client.query("ROLLBACK");
          inTransaction = false;
          return fail(
            res,
            409,
            `Save every student's marks for these subjects before finalizing: ${incompleteSubjects.map((row) => row.code).join(", ")}.`,
          );
        }
      }

      const { rows } = await client.query(
        `INSERT INTO semester_finalizations (program, study_year, semester, finalized_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (program, study_year, semester)
         DO UPDATE SET finalized_at = NOW(), finalized_by = EXCLUDED.finalized_by
         RETURNING finalized_at`,
        [program, year, semester, req.portalSession.username],
      );
      finalizedAt = rows[0].finalized_at;
    }

    await client.query("COMMIT");
    inTransaction = false;
    res.json({ saved: true, finalized: isFinalized || finalize, finalizedAt });
  } catch (error) {
    if (inTransaction) await client.query("ROLLBACK");
    next(error);
  } finally {
    client.release();
  }
});

if (process.env.NODE_ENV === "production") {
  const frontendPath = path.resolve(__dirname, "../../frontend/dist");
  app.use(express.static(frontendPath));
  app.get("*", (_req, res) => res.sendFile(path.join(frontendPath, "index.html")));
}

app.use((error, _req, res, _next) => {
  console.error("API request failed:", error.code || error.message || error);
  if (!process.env.DATABASE_URL) {
    return fail(
      res,
      503,
      "PostgreSQL is not configured. Set DATABASE_URL in backend\\.env and apply backend\\schema.sql.",
    );
  }
  if (["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT"].includes(error.code)) {
    return fail(res, 503, "PostgreSQL is unavailable. Start the database and verify DATABASE_URL.");
  }
  if (error.code === "23503") return fail(res, 400, "The selected course or student does not exist.");
  if (error.code === "23514") return fail(res, 400, "The provided class details are invalid.");
  res.status(500).json({ error: "The server could not complete the request." });
});

const server = app.listen(port, () => {
  console.log(`CIA marks API listening on http://localhost:${port}`);
});

async function shutdown() {
  server.close();
  await pool.end();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
