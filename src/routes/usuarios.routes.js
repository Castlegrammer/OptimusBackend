import { Router } from 'express';
import {
  getUsuariosLocal,
  createUsuarioLocal,
  updateUsuarioLocal,
  deleteUsuarioLocal
} from '../controllers/usuarios.controller.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authenticateToken);

router.get('/', getUsuariosLocal);
router.post('/', createUsuarioLocal);
router.put('/:uuid', updateUsuarioLocal);
router.delete('/:uuid', deleteUsuarioLocal);

export default router;
