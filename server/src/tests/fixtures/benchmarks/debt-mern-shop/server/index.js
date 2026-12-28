const express = require('express');
const { processOrderFlow, processBulkOrder } = require('./controllers/orderController');
const { processBulkOrderCopy, listUnsafeOrders } = require('./controllers/duplicateOrderController');

const app = express();
app.use(express.json());

app.post('/api/debt-orders', processOrderFlow);
app.post('/api/debt-orders/bulk', processBulkOrder);
app.post('/api/debt-orders/bulk-copy', processBulkOrderCopy);
app.get('/api/debt-orders', listUnsafeOrders);

module.exports = app;
