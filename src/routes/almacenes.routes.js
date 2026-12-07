import { Router } from 'express';
import {
  getAlmacenes,
  getAlmacenesStock,
  createAlmacen,
  updateAlmacen,
  deleteAlmacen
} from '../controllers/almacenes.controller.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authenticateToken);

router.get('/', getAlmacenes);
router.get('/stock', getAlmacenesStock);
router.post('/', createAlmacen);
router.put('/:uuid', updateAlmacen);
router.delete('/:uuid', deleteAlmacen);

export default router;
