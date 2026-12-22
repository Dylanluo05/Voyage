import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  createSavedPlaces,
  deleteSavedPlace,
  extractFromPost,
  listSavedPlaces,
  updateSavedPlace,
} from '../controllers/savedPlacesController';

const router = Router();

router.use(requireAuth);

router.get('/', listSavedPlaces);
router.post('/', createSavedPlaces);
router.post('/extract', extractFromPost);
router.patch('/:id', updateSavedPlace);
router.delete('/:id', deleteSavedPlace);

export default router;
