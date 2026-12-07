import { Router } from 'express';
import {
  getTraslados,
  getTrasladoByUuid,
  createTraslado,
  updateTrasladoEstado
} from '../controllers/traslados.controller.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authenticateToken);

router.get('/', getTraslados);
router.get('/:uuid', getTrasladoByUuid);
router.post('/', createTraslado);
router.put('/:uuid', updateTrasladoEstado);

export default router;
