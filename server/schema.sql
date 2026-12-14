CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  register_number VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  department VARCHAR(120) NOT NULL,
  year VARCHAR(20) NOT NULL CHECK (year IN ('1st Year', '2nd Year', '3rd Year', '4th Year')),
  attendance VARCHAR(10) NOT NULL DEFAULT 'Present' CHECK (attendance IN ('Present', 'Absent')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
