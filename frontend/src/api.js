async function request(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json", ...options.headers },
    credentials: "same-origin",
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return body;
}

export const api = {
  getSession: () => request("/auth/session"),
  login: (username, password, role) =>
    request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password, role }),
    }),
  logout: () => request("/auth/logout", { method: "POST" }),
  getCourses: (program, semester) =>
    request(`/courses?program=${encodeURIComponent(program)}&semester=${semester}`),
  getStudents: (program, year, semester) =>
    request(
      `/students?program=${encodeURIComponent(program)}&year=${year}&semester=${semester}`,
    ),
  getSummary: (program, year, semester) =>
    request(
      `/summary?program=${encodeURIComponent(program)}&year=${year}&semester=${semester}`,
    ),
  getSemesterStatus: (program, year, semester) =>
    request(
      `/semester-status?program=${encodeURIComponent(program)}&year=${year}&semester=${semester}`,
    ),
  getMarks: (courseId) => request(`/courses/${courseId}/marks`),
  addCourse: (course) =>
    request("/courses", { method: "POST", body: JSON.stringify(course) }),
  addStudent: (student) =>
    request("/students", { method: "POST", body: JSON.stringify(student) }),
  importStudents: (roster) =>
    request("/students/import", { method: "POST", body: JSON.stringify(roster) }),
  saveSemester: (sheet) =>
    request("/semester/save", {
      method: "POST",
      body: JSON.stringify(sheet),
    }),
};
