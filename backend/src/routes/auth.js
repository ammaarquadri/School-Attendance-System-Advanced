import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import * as c from '../controllers/authController.js';

const router = Router();
router.post('/login', c.login);
router.get('/me', authenticate, c.me);
router.post('/change-password', authenticate, c.changePassword);
router.post('/logout', authenticate, c.logout);
router.post('/logout-all', authenticate, c.logoutEverywhere);
export default router;
