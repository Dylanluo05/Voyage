import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  createSavedPlaces,
  deleteSavedPlace,
  extractFromPost,
  listSavedPlaces,
  updateSavedPlace,
} from '../controllers/savedPlacesController';
import { addSavedToTrip, createSavedPlan, draftSavedPlan } from '../controllers/savedPlansController';

const router = Router();

router.use(requireAuth);

router.get('/', listSavedPlaces);
router.post('/', createSavedPlaces);
router.post('/extract', extractFromPost);
router.post('/plan-draft', draftSavedPlan);
router.post('/plan', createSavedPlan);
router.post('/add-to-trip', addSavedToTrip);
router.patch('/:id', updateSavedPlace);
router.delete('/:id', deleteSavedPlace);

export default router;
