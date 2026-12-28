const express = require('express');
const { getMyOrders, placeOrder } = require('../controllers/orderController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
router.get('/', protect, getMyOrders);
router.post('/', protect, placeOrder);

module.exports = router;
