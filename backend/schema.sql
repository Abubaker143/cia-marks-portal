CREATE TABLE IF NOT EXISTS courses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program TEXT NOT NULL CHECK (program IN ('B.Sc. Computer Science', 'MCA')),
  semester SMALLINT NOT NULL CHECK (semester BETWEEN 1 AND 6),
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  is_self_learning BOOLEAN NOT NULL DEFAULT FALSE,
  max_marks JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (program, semester, code)
);

CREATE TABLE IF NOT EXISTS students (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  register_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  program TEXT NOT NULL CHECK (program IN ('B.Sc. Computer Science', 'MCA')),
  study_year SMALLINT NOT NULL CHECK (study_year BETWEEN 1 AND 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (program = 'MCA' AND study_year BETWEEN 1 AND 2) OR
    (program = 'B.Sc. Computer Science' AND study_year BETWEEN 1 AND 3)
  )
);

ALTER TABLE students DROP COLUMN IF EXISTS semester;

CREATE TABLE IF NOT EXISTS course_marks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id BIGINT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  marks JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (course_id, student_id)
);

CREATE TABLE IF NOT EXISTS semester_finalizations (
  program TEXT NOT NULL CHECK (program IN ('B.Sc. Computer Science', 'MCA')),
  study_year SMALLINT NOT NULL,
  semester SMALLINT NOT NULL CHECK (semester BETWEEN 1 AND 6),
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finalized_by TEXT NOT NULL,
  PRIMARY KEY (program, study_year, semester),
  CHECK (
    (program = 'MCA' AND study_year BETWEEN 1 AND 2) OR
    (program = 'B.Sc. Computer Science' AND study_year BETWEEN 1 AND 3)
  ),
  CHECK (semester IN (study_year * 2 - 1, study_year * 2))
);

CREATE INDEX IF NOT EXISTS students_class_idx ON students (program, study_year);
CREATE INDEX IF NOT EXISTS courses_class_idx ON courses (program, semester);
