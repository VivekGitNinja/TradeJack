const express = require('express');
const {
  list,
  summary,
  getOne,
  create,
  update,
  remove,
  bulkCreate,
} = require('../controllers/transactionController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

router.use(protect);
router.get('/summary', summary);
router.post('/bulk', bulkCreate);
router.route('/').get(list).post(create);
router.route('/:id').get(getOne).put(update).delete(remove);

module.exports = router;
