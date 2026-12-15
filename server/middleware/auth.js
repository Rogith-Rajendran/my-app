import { verifyAccessToken } from '../security/crypto.js';

export async function authenticate(req, res, next) {
  const bearer = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  const cookie = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('attendance_token='))?.slice('attendance_token='.length);
  try {
    const user = verifyAccessToken(bearer ?? cookie);
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    const { rowCount } = await req.pool.query('SELECT 1 FROM users WHERE id=$1 AND is_active=TRUE', [user.sub]);
    if (!rowCount) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = user;
    next();
  } catch (error) { next(error); }
}

export function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'You are not authorized to perform this action.' });
    next();
  };
}
