import { Router } from 'express';
import { verifyPassword, signAccessToken } from '../security/crypto.js';
import { audit } from '../services/audit.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
const cookieOptions = `Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

router.post('/login', async (req, res, next) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password || password.length > 256) return res.status(400).json({ error: 'Email and password are required.' });
  try {
    const { rows } = await req.pool.query(
      'SELECT id, email, name, role, student_id, password_hash FROM users WHERE lower(email) = $1 AND is_active = TRUE', [email],
    );
    if (!rows[0] || !(await verifyPassword(password, rows[0].password_hash))) {
      await audit(req.pool, null, 'LOGIN_FAILED', 'USER', null, { reason: 'INVALID_CREDENTIALS' });
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    const user = rows[0];
    res.setHeader('Set-Cookie', `attendance_token=${signAccessToken(user)}; ${cookieOptions}`);
    await audit(req.pool, user.id, 'LOGIN', 'USER', user.id);
    res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role, studentId: user.student_id } });
  } catch (error) { next(error); }
});

router.post('/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `attendance_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  res.status(204).end();
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const { rows } = await req.pool.query('SELECT id,email,name,role,student_id FROM users WHERE id=$1 AND is_active=TRUE', [req.user.sub]);
    if (!rows[0]) return res.status(401).json({ error: 'Please sign in to continue.' });
    const row = rows[0];
    res.json({ user: { id: row.id, email: row.email, name: row.name, role: row.role, studentId: row.student_id } });
  } catch (error) { next(error); }
});

export default router;
