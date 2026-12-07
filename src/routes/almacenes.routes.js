import { Router } from 'express';
import {
  getAlmacenes,
  getAlmacenesStock,
  createAlmacen,
  updateAlmacen,
  deleteAlmacen,
  getAjustesInventario,
  createAjusteInventario,
  createConteoFisico
} from '../controllers/almacenes.controller.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authenticateToken);

router.get('/', getAlmacenes);
router.get('/stock', getAlmacenesStock);
router.get('/ajustes', getAjustesInventario);
router.post('/ajustes', createAjusteInventario);
router.post('/conteo-fisico', createConteoFisico);
router.post('/', createAlmacen);
router.put('/:uuid', updateAlmacen);
router.delete('/:uuid', deleteAlmacen);

export default router;
