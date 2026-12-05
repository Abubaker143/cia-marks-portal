import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";

const CLASS_OPTIONS = [
  { id: "bsc-1", label: "1st Year", program: "B.Sc. Computer Science", year: 1 },
  { id: "bsc-2", label: "2nd Year", program: "B.Sc. Computer Science", year: 2 },
  { id: "bsc-3", label: "3rd Year", program: "B.Sc. Computer Science", year: 3 },
  { id: "mca-1", label: "1st MCA", program: "MCA", year: 1 },
  { id: "mca-2", label: "2nd MCA", program: "MCA", year: 2 },
];

const MARK_FIELDS = [
  ["assignment1", "Assignment 1"],
  ["assignment2", "Assignment 2"],
  ["cia1", "CIA 1"],
  ["cia2", "CIA 2"],
  ["cia3", "CIA 3"],
  ["modelTheory", "Model Exam Theory"],
  ["attendance", "Attendance"],
];

function calculate(row, course) {
  const marks = row.marks || {};
  const assignmentScore =
    ((Number(marks.assignment1) || 0) + (Number(marks.assignment2) || 0)) / 2;
  const cia = [marks.cia1, marks.cia2, marks.cia3]
    .map((mark) => Number(mark) || 0)
    .sort((a, b) => b - a);
  const bestTwo = ((cia[0] + cia[1]) / 2 / 25) * 5;
  const total =
    assignmentScore +
    bestTwo +
    ((Number(marks.modelTheory) || 0) / 75) * 10 +
    (Number(marks.attendance) || 0);
  return { bestTwo, total: course.is_self_learning ? null : total };
}

function getMaximum(key, course) {
  if (key.startsWith("cia")) return course.max_marks.cia;
  if (key.startsWith("assignment")) {
    return course.max_marks.assignment;
  }
  return course.max_marks[key];
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function parseClassLabel(label) {
  const s = String(label).trim();
  const upper = s.toUpperCase();
  let program = null;
  if (upper.includes("MCA")) program = "MCA";
  else if (upper.includes("BSC") || upper.includes("B.SC") || upper.includes("B.SC.")) program = "B.Sc. Computer Science";
  if (!program) return null;
  const m = s.match(/\b([1-3])\b/);
  if (!m) return null;
  const year = Number(m[1]);
  if (program === "MCA" && (year < 1 || year > 2)) return null;
  if (program === "B.Sc. Computer Science" && (year < 1 || year > 3)) return null;
  return { program, year };
}

function parseStudentCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) return { error: "CSV must have a header row and at least one student row." };
  const header = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const idx = {};
  header.forEach((h, i) => {
    if (h.includes("name")) idx.name = i;
    else if (h.includes("register") || h.includes("roll") || h === "regno" || h === "reg no") idx.reg = i;
    else if (h.includes("class") || h.includes("year") || h.includes("program")) idx.class = i;
  });
  if (idx.name == null || idx.reg == null) {
    return { error: "CSV must contain Name and Register Number columns." };
  }
  const groups = {};
  const order = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const rawClass = idx.class != null ? cols[idx.class] : "";
    let classInfo = rawClass ? parseClassLabel(rawClass) : null;
    if (!classInfo) {
      return { error: `Row ${i + 1}: Class column is missing or unrecognized (e.g. "B.Sc. Computer Science 1" or "MCA 1").` };
    }
    let name = cols[idx.name] ? cols[idx.name].replace(/^"|"$/g, "").trim() : "";
    let reg = cols[idx.reg] ? cols[idx.reg].replace(/^"|"$/g, "").trim() : "";
    if (!name || !reg) continue;
    const key = `${classInfo.program}|${classInfo.year}`;
    if (!groups[key]) {
      groups[key] = { ...classInfo, students: [] };
      order.push(key);
    }
    groups[key].students.push({ name, registerNumber: reg });
  }
  if (order.length === 0) return { error: "No valid student rows found." };
  return { groups, order };
}

function formatClassKey(key) {
  const [program, year] = key.split("|");
  return `${program} — Year ${year}`;
}

function CollegeHeader({ children }) {
  return (
    <header className="portal-header">
      <div className="college-brand">
        <img src="/college-logo.jpg" alt="Erode Arts and Science College logo" />
        <div>
          <strong>ERODE ARTS AND SCIENCE COLLEGE</strong>
          <span>Department of Computer Science · Aided</span>
        </div>
      </div>
      {children}
    </header>
  );
}

function App() {
  const [authRole, setAuthRole] = useState(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginRole, setLoginRole] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [classId, setClassId] = useState("");
  const [semester, setSemester] = useState("");
  const [courses, setCourses] = useState([]);
  const [students, setStudents] = useState([]);
  const [rows, setRows] = useState([]);
  const [courseId, setCourseId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [semesterFinalized, setSemesterFinalized] = useState(false);
  const [finalizedAt, setFinalizedAt] = useState(null);
  const [marksDirty, setMarksDirty] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importGroups, setImportGroups] = useState([]);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importSuccess, setImportSuccess] = useState("");

  const selectedClass = CLASS_OPTIONS.find((item) => item.id === classId);
  const semesterOptions = selectedClass
    ? [selectedClass.year * 2 - 1, selectedClass.year * 2]
    : [];
  const selectedCourse = courses.find((course) => String(course.id) === courseId);

  useEffect(() => {
    let active = true;
    api
      .getSession()
      .then((session) => {
        if (active) {
          setUsername(session.authenticated ? session.username : "");
          setAuthRole(session.authenticated ? session.role : null);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleExpiredSession = useCallback((requestError) => {
    if (requestError.status === 401) {
      setAuthRole(null);
      setUsername("");
      setLoginRole("");
      setError("Your session expired. Please log in again.");
    }
  }, []);

  const loadClass = useCallback(async (isActive) => {
    if (!selectedClass || !semester) return;
    setLoading(true);
    setError("");
    setRows([]);
    setMarksDirty(false);
    setCourses([]);
    setStudents([]);
    setCourseId("");
    try {
      const [courseData, studentData] = await Promise.all([
        api.getCourses(selectedClass.program, semester),
        api.getStudents(selectedClass.program, selectedClass.year, semester),
      ]);
      if (!isActive()) return;
      const status = await api.getSemesterStatus(
        selectedClass.program,
        selectedClass.year,
        semester,
      );
      if (!isActive()) return;
      setCourses(courseData);
      setStudents(studentData);
      setSemesterFinalized(status.finalized);
      setFinalizedAt(status.finalizedAt);
    } catch (requestError) {
      if (!isActive()) return;
      setError(requestError.message);
      handleExpiredSession(requestError);
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [handleExpiredSession, selectedClass, semester]);

  useEffect(() => {
    let active = true;
    if (selectedClass && semester) {
      loadClass(() => active);
    }
    return () => {
      active = false;
    };
  }, [loadClass, selectedClass, semester]);

  useEffect(() => {
    let active = true;
    if (!selectedCourse) {
      setRows([]);
      return () => {
        active = false;
      };
    }
    setError("");
    api
      .getMarks(selectedCourse.id)
      .then((data) => {
        if (active) {
          setRows(data);
          setMarksDirty(false);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message);
          handleExpiredSession(requestError);
        }
      });
    return () => {
      active = false;
    };
  }, [handleExpiredSession, selectedCourse]);

  async function submitLogin(event) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError("");
    try {
      const session = await api.login(username, password, loginRole);
      setUsername(session.username);
      setPassword("");
      setAuthRole(session.role);
      setLoginRole("");
    } catch (requestError) {
      setLoginError(requestError.message);
    } finally {
      setLoginBusy(false);
    }
  }

  async function logout(force = false) {
    if (marksDirty && !force && !window.confirm("Discard unsaved marks and log out?")) return false;
    setError("");
    try {
      await api.logout();
      if (marksDirty && !force && selectedCourse) {
        const savedRows = await api.getMarks(selectedCourse.id);
        setRows(savedRows);
      }
      setAuthRole(null);
      setUsername("");
      setLoginRole("");
      setPassword("");
      setMarksDirty(false);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    }
  }

  async function beginCorrectionLogin() {
    if (authRole && !(await logout())) return;
    setUsername("");
    setLoginRole("correction");
    setLoginError("");
  }

  function confirmDiscard() {
    return !marksDirty || window.confirm("Discard unsaved marks?");
  }

  function changeClass(value) {
    if (!confirmDiscard()) return;
    setClassId(value);
    setSemester("");
    setCourses([]);
    setStudents([]);
    setRows([]);
    setCourseId("");
    setSemesterFinalized(false);
    setFinalizedAt(null);
    setMarksDirty(false);
    setLoginRole("");
    setLoading(false);
    setError("");
  }

  async function saveSheet(finalize) {
    if (!selectedClass || !selectedCourse || !rows.length) return;
    if (
      finalize &&
      !window.confirm(
        "Final Save will lock marks for every subject in this semester. Further edits require Correction Login. Continue?",
      )
    ) {
      return;
    }
    setSaveBusy(true);
    setError("");
    try {
      const result = await api.saveSemester({
        program: selectedClass.program,
        year: selectedClass.year,
        semester: Number(semester),
        courseId: selectedCourse.id,
        finalize,
        entries: rows.map((row) => ({
          studentId: row.id,
          marks: row.marks || {},
        })),
      });
      setMarksDirty(false);
      if (result.finalized) {
        setSemesterFinalized(true);
        setFinalizedAt(result.finalizedAt);
      }
      if (finalize) await logout(true);
    } catch (requestError) {
      setError(requestError.message);
      handleExpiredSession(requestError);
    } finally {
      setSaveBusy(false);
    }
  }

  function updateMark(studentId, key, value) {
    const maximum = getMaximum(key, selectedCourse);
    const parsedValue = Number(value);
    const markValue =
      value === "" || !Number.isFinite(parsedValue)
        ? null
        : Math.min(maximum, Math.max(0, parsedValue));
    setRows((current) =>
      current.map((row) =>
        row.id === studentId
          ? { ...row, marks: { ...row.marks, [key]: markValue } }
          : row,
      ),
    );
    setMarksDirty(true);
  }

  function handleImportFile(event) {
    const file = event.target.files?.[0] ?? null;
    setImportFile(file);
    setImportError("");
    setImportSuccess("");
    setImportGroups([]);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = parseStudentCsv(ev.target.result);
      if (result.error) {
        setImportError(result.error);
        return;
      }
      setImportGroups(Object.values(result.groups));
    };
    reader.onerror = () => setImportError("Could not read the uploaded file.");
    reader.readAsText(file);
  }

  async function doImport() {
    if (importGroups.length === 0) return;
    setImportBusy(true);
    setImportError("");
    setImportSuccess("");
    try {
      let total = 0;
      for (const group of importGroups) {
        await api.importStudents({
          program: group.program,
          year: group.year,
          semester: group.year * 2 - 1,
          students: group.students,
        });
        total += group.students.length;
      }
      setImportSuccess(`Imported ${total} students across ${importGroups.length} class(es).`);
      setImportGroups([]);
      setImportFile(null);
    } catch (err) {
      setImportError(err.message || "Import failed.");
    } finally {
      setImportBusy(false);
    }
  }

  function exportCsv() {
    if (!selectedCourse) return;
    const headers = [
      "Student Name",
      "Register Number",
      ...MARK_FIELDS.map(([, label]) => label),
      "Best Two CIA / 5",
      "Course Total",
    ];
    const data = rows.map((row) => {
      const result = calculate(row, selectedCourse);
      return [
        row.name,
        row.register_number,
        ...MARK_FIELDS.map(([key]) => row.marks[key] ?? ""),
        result.bestTwo,
        result.total ?? "Excluded (Self Learning)",
        
      ];
    });
    const content = [headers, ...data]
      .map((line) => line.map(csvCell).join(","))
      .join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([content], { type: "text/csv;charset=utf-8" }),
    );
    link.download = `${selectedCourse.code}-semester-${semester}-marks.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const canEdit = authRole === "correction"
    ? semesterFinalized
    : authRole === "staff" && !semesterFinalized;

  return (
    <main className="portal">
      <CollegeHeader>
        <div className="account">
          <span className="view-badge">{authRole ? `${authRole} mode` : "Student view"}</span>
          {authRole ? (
            <>
              <span>{username}</span>
              {authRole === "staff" && (
                <button
                  className="correction-button"
                  type="button"
                  disabled={!semesterFinalized}
                  title={semesterFinalized ? "Log in for an authorized correction" : "Correction login is available after Final Save"}
                  onClick={beginCorrectionLogin}
                >
                  Correction Login
                </button>
              )}
              <button className="secondary-button" type="button" onClick={logout}>
                {authRole === "correction" ? "Correction Logout" : "Staff Logout"}
              </button>
            </>
          ) : (
            <button className="secondary-button" type="button" onClick={() => setLoginRole("staff")}>
              Staff Login
            </button>
          )}
        </div>
      </CollegeHeader>
      <h1 className="portal-title">CIA PORTAL</h1>
      <button
        className="secondary-button"
        type="button"
        onClick={() => setShowImport(!showImport)}
      >
        {showImport ? "Hide Import" : "Import Roster (CSV)"}
      </button>
      <p className="public-notice">
        {canEdit
          ? `${authRole === "correction" ? "Correction" : "Staff"} editing mode · Save before switching subjects`
          : "Read-only student view · Choose your class, semester, and subject"}
      </p>

      {showImport && (
        <section className="import-panel" aria-label="Import student roster">
          <h2>Import Students</h2>
          <p>Upload a CSV with columns: <strong>Class</strong>, <strong>Name</strong>, <strong>Register Number</strong>. Class examples: <code>B.Sc. Computer Science 1</code>, <code>MCA 2</code>.</p>
          <label>
            CSV file
            <input
              type="file"
              accept=".csv"
              onChange={handleImportFile}
              disabled={importBusy}
            />
          </label>
          {importFile && <p className="field-hint">Selected: {importFile.name}</p>}
          {importGroups.length > 0 && (
            <>
              <p>Detected {importGroups.reduce((sum, g) => sum + g.students.length, 0)} students across {importGroups.length} class(es):</p>
              <ul>
                {importGroups.map((group) => (
                  <li key={group.program + group.year}>
                    {formatClassKey(`${group.program}|${group.year}`)} — {group.students.length} students
                  </li>
                ))}
              </ul>
              <button
                className="secondary-button"
                type="button"
                disabled={importBusy}
                onClick={doImport}
              >
                {importBusy ? "Importing..." : "Import All Students"}
              </button>
            </>
          )}
          {importError && <p className="error-message" role="alert">{importError}</p>}
          {importSuccess && <p className="status-message">{importSuccess}</p>}
          <button className="cancel-button" type="button" onClick={() => setShowImport(false)}>Close</button>
        </section>
      )}

      <section className="selection-panel" aria-label="Choose class, semester, and subject">
        <label>
          Year / Class
          <select value={classId} disabled={saveBusy} onChange={(event) => changeClass(event.target.value)}>
            <option value="">Choose year / class</option>
            <optgroup label="B.Sc. Computer Science">
              {CLASS_OPTIONS.filter((item) => item.program !== "MCA").map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </optgroup>
            <optgroup label="MCA">
              {CLASS_OPTIONS.filter((item) => item.program === "MCA").map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </optgroup>
          </select>
        </label>

        <label>
          Semester{!selectedClass ? " · choose class first" : ""}
          <select
            value={semester}
            disabled={!selectedClass || saveBusy}
            aria-describedby="semester-help"
            onChange={(event) => {
              if (!confirmDiscard()) return;
              setSemester(event.target.value);
              setCourses([]);
              setStudents([]);
              setRows([]);
              setCourseId("");
              setSemesterFinalized(false);
              setFinalizedAt(null);
              setMarksDirty(false);
              setLoginRole("");
              setLoading(false);
              setError("");
            }}
          >
            <option value="">
              {selectedClass ? "Choose semester" : "Choose year / class first"}
            </option>
            {semesterOptions.map((item) => (
              <option key={item} value={item}>Semester {item}</option>
            ))}
          </select>
          <span className="field-hint" id="semester-help">
            {selectedClass
              ? `Available semesters: ${semesterOptions.join(" and ")}`
              : "Select a year or MCA class to enable its semesters."}
          </span>
        </label>

        <label>
          Subject
          <select
            value={courseId}
            disabled={!semester || loading || !courses.length || saveBusy}
            onChange={(event) => {
              if (confirmDiscard()) setCourseId(event.target.value);
            }}
          >
            <option value="">
              {loading ? "Loading subjects..." : courses.length ? "Choose subject" : "Choose class and semester"}
            </option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.code} — {course.title}{course.is_self_learning ? " (Self Learning)" : ""}
              </option>
            ))}
          </select>
        </label>
      </section>

      {loginRole && (
        <form className="login-form login-panel" onSubmit={submitLogin}>
          <div>
            <h2>{loginRole === "correction" ? "Correction Login" : "Staff Login"}</h2>
            <p>{loginRole === "correction" ? "Reopen this finalized semester for corrections." : "Sign in to enter and save marks."}</p>
          </div>
          <label>
            Username
            <input
              autoComplete="username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label>
            Password
            <input
              autoComplete="current-password"
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {loginError && <p className="error-message" role="alert">{loginError}</p>}
          <div className="button-row">
            <button type="submit" disabled={loginBusy}>
              {loginBusy ? "Logging in..." : "Log in"}
            </button>
            <button
              className="cancel-button"
              type="button"
              onClick={() => {
                setLoginRole("");
                setLoginError("");
                setPassword("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && <p className="error-message" role="alert">{error}</p>}
      {loading && <p className="status-message">Loading class subjects and students...</p>}
      {!loading && semester && !courses.length && !error && (
        <p className="status-message">No subjects are set up for this semester.</p>
      )}

      {selectedClass && semester && (
        <div className={`semester-banner ${semesterFinalized ? "finalized" : "open"}`}>
          <span className="status-dot" />
          <div>
            <strong>{semesterFinalized ? "Semester finalized" : "Marks entry open"}</strong>
            <span>
              {semesterFinalized
                ? `All subjects are locked${finalizedAt ? ` · Saved ${new Date(finalizedAt).toLocaleString()}` : ""}.`
                : "Each subject can be saved as a draft before Final Save locks the semester."}
            </span>
          </div>
        </div>
      )}

      {selectedCourse && (
        <section className="marks-section">
          <div className="subject-heading">
            <div>
              <h2>{selectedCourse.code} — {selectedCourse.title}</h2>
              <p>{selectedClass?.label} · Semester {semester} · {students.length} students</p>
            </div>
            <div className="subject-actions">
              {marksDirty && canEdit && <span className="unsaved-label">Unsaved changes</span>}
              <button
                className="secondary-button"
                type="button"
                disabled={!rows.length || saveBusy} 
                onClick={exportCsv}
              >
                Export CSV
              </button>
              {canEdit && authRole === "staff" && (
                <>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={!rows.length || saveBusy}
                    onClick={() => saveSheet(false)}
                  >
                    {saveBusy ? "Saving..." : "Save Subject"}
                  </button>
                  <button
                    className="finalize-button"
                    type="button"
                    disabled={!rows.length || saveBusy}
                    onClick={() => saveSheet(true)}
                  >
                    Final Save Semester
                  </button>
                </>
              )}
              {canEdit && authRole === "correction" && (
                <button
                  className="finalize-button"
                  type="button"
                  disabled={!rows.length || saveBusy}
                  onClick={() => saveSheet(true)}
                >
                  {saveBusy ? "Saving..." : "Save Correction & Log out"}
                </button>
              )}
            </div>
          </div>
          {selectedCourse.is_self_learning && (
            <p className="status-message">Self Learning marks are kept separately and excluded from the overall total.</p>
          )}
          {canEdit && authRole === "staff" && (
            <p className="editing-help">Save each subject, then use Final Save Semester when all subjects are ready.</p>
          )}
          {!canEdit && authRole === "staff" && semesterFinalized && (
            <p className="editing-help">This semester is locked. Use Correction Login to make an authorized correction.</p>
          )}
          {rows.length ? (
            <div className="table-scroll">
              <table className="marks-table">
                <colgroup>
                  <col className="student-name-col" />
                  <col className="register-col" />
                  {MARK_FIELDS.map(([key]) => <col className="mark-col" key={key} />)}
                  <col className="derived-col" />
                  <col className="derived-col" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Student Name</th>
                    <th>Register Number</th>
                    {MARK_FIELDS.map(([key, label]) => (
                      <th key={key}>{label} <small>/ {getMaximum(key, selectedCourse)}</small></th>
                    ))}
                    <th>Best Two CIA <small>/ 5</small></th>
                    <th>Total <small>/ {selectedCourse.is_self_learning ? "—" : 25}</small></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const result = calculate(row, selectedCourse);
                    return (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td>{row.register_number}</td>
                        {MARK_FIELDS.map(([key]) => {
                          const maximum = getMaximum(key, selectedCourse);
                          return (
                            <td key={key}>
                              {canEdit ? (
                                <input
                                  aria-label={`${key} mark for ${row.name}`}
                                  className="mark-input"
                                  type="number"
                                  min="0"
                                  max={maximum}
                                  step="0.5"
                                  disabled={saveBusy}
                                  value={row.marks[key] ?? ""}
                                  onChange={(event) => updateMark(row.id, key, event.target.value)}
                                />
                              ) : (
                                <span>{row.marks[key] ?? "—"}</span>
                              )}
                            </td>
                          );
                        })}
                        <td>{result.bestTwo.toFixed(2)}</td>
                        <td>{result.total === null ? "Excluded" : result.total.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="status-message">No students are listed for this class.</p>
          )}
        </section>
      )}
    </main>
  );
}

export default App;
