import { Router } from 'express';
import { authenticate, requirePasswordChanged } from '../middleware/auth.js';
import { asyncHandler } from '../utils/errors.js';
import { parse, isoDate } from '../validators/rules.js';
import { checkHoliday } from '../services/holidayService.js';

const router = Router();
// Any logged-in user: is this date a school holiday?  GET /api/holidays/check?date=YYYY-MM-DD
router.get('/holidays/check', authenticate, requirePasswordChanged, asyncHandler(async (req, res) => {
  const { date } = parse(req.query, { date: isoDate() });
  res.json(await checkHoliday(req.app.locals.ctx.pool, date));
}));
export default router;
