import { Router } from 'express';
import {
  getGastos,
  getGastoComprobante,
  createGasto,
  updateGasto,
  marcarGastoPagado,
  deleteGasto
} from '../controllers/gastos.controller.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authenticateToken);

router.get('/', getGastos);
router.get('/:uuid/comprobante', getGastoComprobante);
router.post('/', createGasto);
router.put('/:uuid', updateGasto);
router.post('/:uuid/pagar', marcarGastoPagado);
router.delete('/:uuid', deleteGasto);

export default router;
