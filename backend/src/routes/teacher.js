import { Router } from 'express';
import { authenticate, allow, requirePasswordChanged } from '../middleware/auth.js';
import * as c from '../controllers/teacherController.js';

const router = Router();
router.use(authenticate, allow('TEACHER'), requirePasswordChanged);
router.get('/dashboard', c.dashboard);
router.get('/classes', c.classes);
router.get('/classes/:id/attendance', c.classAttendance);
router.post('/classes/:id/attendance', c.submitAttendance);
router.get('/classes/:id/history', c.history);
export default router;
