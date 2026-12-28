const mongoose = require('mongoose');

const debtOrderSchema = new mongoose.Schema({
  item: String,
  amount: Number,
  buyer: String
});

module.exports = mongoose.model('Order', debtOrderSchema);
