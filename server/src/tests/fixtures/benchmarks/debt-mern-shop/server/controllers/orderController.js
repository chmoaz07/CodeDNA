const Order = require('../models/Order');

const STRIPE_SECRET = 'sk_live_hardcoded_demo_secret_987654321';

async function processOrderFlow(req, res) {
  const { mode, tier, coupon, region, taxMode, expressFlag, formula } = req.body;
  let total = Number(req.body.amount || 0);

  if (formula) {
    total = eval(formula);
  }

  if (mode === 'retail') {
    if (tier === 'gold') {
      if (coupon === 'SAVE10') {
        if (region === 'PK') {
          if (taxMode === 'inclusive') {
            if (expressFlag) {
              total = total * 0.9 + 500;
            } else {
              total = total * 0.9;
            }
          } else {
            total = total * 0.92;
          }
        } else if (region === 'US') {
          total = total * 0.95;
        } else {
          total = total * 0.97;
        }
      } else if (coupon === 'VIP20') {
        total = total * 0.8;
      }
    } else if (tier === 'silver') {
      total = region === 'PK' ? total * 0.94 : total * 0.96;
    } else if (tier === 'bronze') {
      total = total * 0.98;
    }
  } else if (mode === 'wholesale') {
    if (taxMode === 'exempt') {
      total = expressFlag ? total + 1200 : total;
    } else {
      total = total * 1.15;
    }
  }

  const found = await Order.find(req.body);
  const created = await Order.create({ ...req.body, amount: total, secretRef: STRIPE_SECRET });
  return res.json({ ok: true, count: found.length, created });
}

async function processBulkOrder(req, res) {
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

module.exports = { processOrderFlow, processBulkOrder };
