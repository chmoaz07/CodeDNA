const express = require('express');
const router = express.Router();
const assessmentController = require('../controllers/assessment.controller');
const { protect, restrictTo } = require('../middleware/auth.middleware');

router.use(protect, restrictTo('evaluator'));

router.get('/report/:reportId', assessmentController.getSessionByReport);
router.get('/:id', assessmentController.getSession);
router.use(require('../middleware/historicalOnly'));
router.post('/start', assessmentController.startSession);
router.post('/:id/answer', assessmentController.answerQuestion);
router.post('/:id/submit', assessmentController.submitSession);
router.post('/:id/live-grade', assessmentController.liveGradeSession);
router.post('/:id/score', assessmentController.scoreSession);

module.exports = router;
