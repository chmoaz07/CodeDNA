const Order = require('../models/Order');

async function processBulkOrderCopy(req, res) {
  const list = req.body.items || [];
  const results = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (entry && entry.amount > 0 && entry.item) {
      const tax = entry.amount * 0.17;
      const net = entry.amount + tax;
      const saved = await Order.create({ item: entry.item, amount: net, buyer: req.body.buyer || 'guest' });
      results.push(saved);
    }
  }
  return res.json({ batch: results.length, results });
}

async function listUnsafeOrders(req, res) {
  const docs = await Order.find(req.query);
  return res.json(docs);
}

module.exports = { processBulkOrderCopy, listUnsafeOrders };
