const Product = require('../models/Product');

async function listProducts(req, res) {
  try {
    const items = await Product.find({}).limit(50);
    return res.status(200).json({ products: items });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load products' });
  }
}

async function createProduct(req, res) {
  try {
    const { title, sku, price, stock } = req.body;
    if (!title || !sku || Number(price) <= 0) {
      return res.status(400).json({ message: 'Valid product details are required' });
    }
    const created = await Product.create({ title: String(title), sku: String(sku), price: Number(price), stock: Number(stock || 0) });
    return res.status(201).json({ product: created });
  } catch (err) {
    return res.status(500).json({ message: 'Product creation error' });
  }
}

module.exports = { listProducts, createProduct };
