import { Router } from 'express';
import { authenticate, allow, requirePasswordChanged } from '../middleware/auth.js';
import * as c from '../controllers/adminController.js';

const router = Router();
router.use(authenticate, allow('ADMIN'), requirePasswordChanged);

router.get('/dashboard', c.dashboard);

router.get('/classes', c.listClasses);
router.post('/classes', c.createClass);
router.get('/classes/:id', c.getClass);
router.put('/classes/:id', c.updateClass);
router.delete('/classes/:id', c.deleteClass);
router.get('/classes/:id/attendance', c.classAttendance);
router.post('/classes/:id/attendance', c.saveAttendance);
router.get('/classes/:id/history', c.classHistoryList);

router.get('/students', c.listStudents);
router.post('/students', c.createStudent);
router.get('/students/:id', c.getStudent);
router.put('/students/:id', c.updateStudent);
router.patch('/students/:id/deactivate', c.deactivateStudent);
router.patch('/students/:id/activate', c.activateStudent);
router.get('/students/:id/attendance', c.studentAttendance);

router.get('/teachers', c.listTeachers);
router.post('/teachers', c.createTeacher);
router.get('/teachers/:id', c.getTeacher);
router.put('/teachers/:id', c.updateTeacher);
router.patch('/teachers/:id/deactivate', c.deactivateTeacher);
router.patch('/teachers/:id/activate', c.activateTeacher);
router.post('/teachers/:id/reset-password', c.resetTeacherPassword);

router.get('/holidays', c.listHolidays);
router.post('/holidays', c.createHoliday);
router.put('/holidays/:id', c.updateHoliday);
router.delete('/holidays/:id', c.deleteHoliday);

router.get('/notifications', c.listNotifications);
router.get('/notifications/:id', c.getNotification);
router.post('/notifications/:id/retry', c.retry);

router.get('/attendance-audit', c.attendanceAudit);
router.get('/audit-log', c.auditLog);
export default router;
