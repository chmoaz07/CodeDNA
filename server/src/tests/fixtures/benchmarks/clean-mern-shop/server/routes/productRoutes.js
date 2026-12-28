const express = require('express');
const { listProducts, createProduct } = require('../controllers/productController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
router.get('/', listProducts);
router.post('/', protect, createProduct);

module.exports = router;
