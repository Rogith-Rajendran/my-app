INSERT INTO students (register_number, name, department, year, attendance) VALUES
  ('CS2024001', 'Aisha Patel', 'Computer Science', '2nd Year', 'Present'),
  ('EC2024008', 'Arjun Menon', 'Electronics', '3rd Year', 'Present'),
  ('ME2024012', 'Meera Krishnan', 'Mechanical', '1st Year', 'Absent'),
  ('CS2024024', 'Rohan Das', 'Computer Science', '4th Year', 'Present'),
  ('CE2024031', 'Nisha Rao', 'Civil Engineering', '2nd Year', 'Absent')
ON CONFLICT (register_number) DO NOTHING;
