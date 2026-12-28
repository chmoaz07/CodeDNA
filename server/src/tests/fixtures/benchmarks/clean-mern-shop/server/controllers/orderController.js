const Order = require('../models/Order');
const Product = require('../models/Product');

async function getMyOrders(req, res) {
  try {
    const orders = await Order.find({ user: req.user.id }).populate('product');
    return res.status(200).json({ orders });
  } catch (err) {
    return res.status(500).json({ message: 'Unable to fetch orders' });
  }
}

async function placeOrder(req, res) {
  try {
    const { productId, quantity } = req.body;
    const qty = Number(quantity);
    if (!productId || !Number.isInteger(qty) || qty < 1) {
      return res.status(400).json({ message: 'Product ID and positive quantity required' });
    }
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }
    const order = await Order.create({
      user: req.user.id,
      product: product._id,
      quantity: qty,
      totalAmount: product.price * qty
    });
    return res.status(201).json({ order });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to place order' });
  }
}

module.exports = { getMyOrders, placeOrder };
