const fs = require('fs');
const os = require('os');
const path = require('path');
const ProjectBlueprintExtractor = require('../services/StructuralEngine/ProjectBlueprintExtractor');

describe('ProjectBlueprintExtractor (Phase 2)', () => {
  const mernFiles = [
    {
      filePath: 'backend/server.js',
      layer: 'backend',
      imports: ['express', 'cors', './routes/orderRoutes'],
      codeContent: `
        const express = require('express');
        const cors = require('cors');
        const orderRouter = require('./routes/orderRoutes');
        const app = express();
        app.use(cors());
        app.use('/api/orders', orderRouter);
      `
    },
    {
      filePath: 'backend/models/Order.js',
      layer: 'backend',
      imports: ['mongoose'],
      codeContent: `
        const mongoose = require('mongoose');
        const orderSchema = new mongoose.Schema({
          user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
          totalAmount: { type: Number, required: true },
          status: { type: String, default: 'pending' }
        }, { timestamps: true });
        module.exports = mongoose.model('Order', orderSchema);
      `
    },
    {
      filePath: 'backend/middleware/authMiddleware.js',
      layer: 'backend',
      imports: ['jsonwebtoken'],
      codeContent: `
        const jwt = require('jsonwebtoken');
        exports.protect = (req, res, next) => {
          jwt.verify(req.headers.authorization, process.env.JWT_SECRET);
          next();
        };
      `
    },
    {
      filePath: 'backend/controllers/orderController.js',
      layer: 'backend',
      imports: ['../models/Order'],
      codeContent: `
        const Order = require('../models/Order');
        exports.createOrder = async (req, res) => {
          try {
            const created = await Order.create(req.body);
            return res.status(201).json({ success: true, order: created });
          } catch (err) {
            return res.status(500).json({ success: false, message: err.message });
          }
        };
        exports.getOrders = async (req, res) => {
          const orders = await Order.find({});
          return res.status(200).json(orders);
        };
      `
    },
    {
      filePath: 'backend/routes/orderRoutes.js',
      layer: 'backend',
      imports: ['express', '../middleware/authMiddleware', '../controllers/orderController'],
      codeContent: `
        const express = require('express');
        const router = express.Router();
        const { protect } = require('../middleware/authMiddleware');
        const { createOrder, getOrders } = require('../controllers/orderController');
        router.post('/createorder', protect, createOrder);
        router.get('/', getOrders);
        module.exports = router;
      `
    },
    {
      filePath: 'client/src/redux/orderSlice.js',
      layer: 'frontend',
      imports: ['@reduxjs/toolkit'],
      codeContent: `
        import { createSlice } from '@reduxjs/toolkit';
        const orderSlice = createSlice({ name: 'orders', initialState: { list: [] }, reducers: {} });
        export default orderSlice.reducer;
      `
    },
    {
      filePath: 'client/src/pages/OrderPage.jsx',
      layer: 'frontend',
      imports: ['react', 'axios', '../redux/orderSlice'],
      codeContent: `
        import React, { useState, useEffect } from 'react';
        import axios from 'axios';
        import orderReducer from '../redux/orderSlice';
        export default function OrderPage() {
          const [orders, setOrders] = useState([]);
          useEffect(() => {
            axios.get('/api/orders').then((r) => setOrders(r.data));
          }, []);
          const handleCreate = () => axios.post('/api/orders/createorder', { totalAmount: 99 });
          return <button onClick={handleCreate}>Order ({orders.length})</button>;
        }
      `
    }
  ];

  const manifest = mernFiles.map((f) => ({
    relativePath: f.filePath,
    layer: f.layer,
    parseStatus: 'success'
  }));

  it('extracts stackProfile, models, mounted routes, controllers, frontendPages, and stitched featureFlows', async () => {
    const bp = await ProjectBlueprintExtractor.extractBlueprint(
      [],
      manifest,
      { fileAnalyses: mernFiles },
      { declaredDependencies: ['react', 'express', 'mongoose', '@reduxjs/toolkit', 'jsonwebtoken'] }
    );

    // 1. Stack Profile
    expect(bp.stackProfile.frameworkType).toBe('MERN');
    expect(bp.stackProfile.frontendFramework).toBe('React');
    expect(bp.stackProfile.backendFramework).toBe('Express');
    expect(bp.stackProfile.database).toBe('MongoDB/Mongoose');
    expect(bp.stackProfile.stateManagement).toContain('Redux Toolkit');
    expect(bp.stackProfile.authMechanisms).toContain('JWT');

    // 2. Mongoose Model
    expect(bp.models).toHaveLength(1);
    expect(bp.models[0]).toMatchObject({
      name: 'Order',
      file: 'backend/models/Order.js',
      fields: ['user', 'product', 'totalAmount', 'status'],
      references: ['User', 'Product'],
      hasTimestamps: true
    });

    // 3. Mounted Express Routes (axios calls in OrderPage must NOT be extracted as routes)
    expect(bp.routes).toHaveLength(2);
    expect(bp.routes).toEqual(expect.arrayContaining([
      {
        method: 'POST',
        path: '/api/orders/createorder',
        file: 'backend/routes/orderRoutes.js',
        middlewares: ['protect'],
        handlerName: 'createOrder'
      },
      {
        method: 'GET',
        path: '/api/orders',
        file: 'backend/routes/orderRoutes.js',
        middlewares: [],
        handlerName: 'getOrders'
      }
    ]));

    // 4. Controllers
    const createCtrl = bp.controllers.find((c) => c.name === 'createOrder');
    const getCtrl = bp.controllers.find((c) => c.name === 'getOrders');
    expect(createCtrl).toBeDefined();
    expect(createCtrl.isAsync).toBe(true);
    expect(createCtrl.hasTryCatch).toBe(true);
    expect(createCtrl.modelsReferenced).toContain('Order');
    expect(createCtrl.httpStatusCodes).toEqual(expect.arrayContaining([201, 500]));
    expect(createCtrl.snippet.length).toBeGreaterThan(20);
    expect(getCtrl.hasTryCatch).toBe(false);

    // 5. Frontend Pages & State
    const orderPage = bp.frontendPages.find((p) => p.name === 'OrderPage');
    const orderSlice = bp.frontendPages.find((p) => p.file === 'client/src/redux/orderSlice.js');
    expect(orderPage).toBeDefined();
    expect(orderPage.kind).toBe('page');
    expect(orderPage.hooksOrDecorators).toEqual(expect.arrayContaining(['useState', 'useEffect']));
    expect(orderPage.apiCalls).toEqual(expect.arrayContaining(['/api/orders', '/api/orders/createorder']));
    expect(orderPage.stateSlicesUsed).toContain('orderSlice');
    expect(orderSlice.kind).toBe('state-slice');

    // 6. Feature Flows
    expect(bp.featureFlows.length).toBeGreaterThanOrEqual(1);
    const orderFlow = bp.featureFlows.find((f) => /order/i.test(f.featureName));
    expect(orderFlow).toBeDefined();
    expect(orderFlow.frontendFiles).toContain('client/src/pages/OrderPage.jsx');
    expect(orderFlow.endpoints).toContain('POST /api/orders/createorder');
    expect(orderFlow.middlewares).toContain('protect');
    expect(orderFlow.controllers).toContain('createOrder');
    expect(orderFlow.models).toContain('Order');
    expect(orderFlow.summary).toContain('Order');

    // 7. Summary Counts
    expect(bp.summaryCounts).toMatchObject({
      totalFiles: 7,
      frontendFiles: 2,
      backendFiles: 5,
      modelsCount: 1,
      routesCount: 2,
      controllersCount: 2,
      pagesCount: 2,
      featureFlowsCount: bp.featureFlows.length
    });
  });

  it('extracts Schemas without new, chained .route() verbs, TS class arrow methods, RTK Query injectEndpoints, and clean stems while excluding .spec.ts', async () => {
    const { classifyFile } = require('../services/IntakeEngine/Tier1.LexicalClassifier');

    const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-p6a-bp-'));
    try {
      const filesSpec = {
        'backend/models/orderModel.js': `
          import mongoose from 'mongoose';
          const reviewSchema = mongoose.Schema({ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, rating: Number });
          const orderSchema = mongoose.Schema({
            user: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' },
            orderItems: [{ qty: Number, product: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Product' } }],
            reviews: [reviewSchema],
            totalPrice: { type: Number, required: true }
          }, { timestamps: true });
          const Order = mongoose.model('Order', orderSchema);
          export default Order;
        `,
        'backend/models/productModel.js': `
          import mongoose from 'mongoose';
          const productSchema = mongoose.Schema({ name: String, price: Number }, { timestamps: true });
          export default mongoose.model('Product', productSchema);
        `,
        'backend/models/userModel.js': `
          import mongoose from 'mongoose';
          const userSchema = mongoose.Schema({ name: String, email: String, password: String }, { timestamps: true });
          export default mongoose.model('User', userSchema);
        `,
        'backend/controllers/orderController.js': `
          import order from '../models/orderModel.js';
          export const addOrderItems = async (req, res) => { const created = await order.create(req.body); return res.status(201).json(created); };
        `,
        'backend/controllers/productController.js': `
          export const getProductById = async (req, res) => res.json({});
          export const updateProduct = async (req, res) => res.json({});
          export const deleteProduct = async (req, res) => res.json({});
        `,
        'backend/controllers/base.ts': `
          export default abstract class BaseCtrl<T> {
            abstract model: any;
            getAll = async (req: any, res: any) => { return res.status(200).json([]); };
          }
        `,
        'backend/controllers/user.ts': `
          import BaseCtrl from './base';
          export default class UserCtrl extends BaseCtrl<any> {
            model = {};
            login = async (req: any, res: any) => { return res.status(200).json({ ok: true }); };
          }
        `,
        'backend/routes/productRoutes.js': `
          import express from 'express';
          import { getProductById, updateProduct, deleteProduct } from '../controllers/productController.js';
          const router = express.Router();
          const protect = (req, res, next) => next();
          const admin = (req, res, next) => next();
          const checkObjectId = (req, res, next) => next();
          router.route('/:id')
            .get(checkObjectId, getProductById)
            .put(protect, admin, checkObjectId, updateProduct)
            .delete(protect, admin, checkObjectId, deleteProduct);
          export default router;
        `,
        'backend/server.js': `
          import express from 'express';
          import productRoutes from './routes/productRoutes.js';
          const app = express();
          app.use('/api/products', productRoutes);
          app.get('/*splat', (req, res) => res.send('ok'));
          export default app;
        `,
        'frontend/src/constants.js': `
          export const ORDERS_URL = '/api/orders';
          export const PRODUCTS_URL = '/api/products';
        `,
        'frontend/src/slices/apiSlice.js': `
          import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
          export const apiSlice = createApi({ baseQuery: fetchBaseQuery({ baseUrl: '' }), endpoints: () => ({}) });
        `,
        'frontend/src/slices/ordersApiSlice.js': `
          import { ORDERS_URL } from '../constants';
          import { apiSlice } from './apiSlice';
          export const ordersApiSlice = apiSlice.injectEndpoints({
            endpoints: (builder) => ({
              createOrder: builder.mutation({ query: (order) => ({ url: ORDERS_URL, method: 'POST', body: order }) }),
              getOrderDetails: builder.query({ query: (id) => ({ url: \`\${ORDERS_URL}/\${id}\` }) }),
            }),
          });
        `,
        'frontend/src/screens/OrderScreen.jsx': `
          import React from 'react';
          import { useGetOrderDetailsQuery } from '../slices/ordersApiSlice';
          export default function OrderScreen() {
            const { data } = useGetOrderDetailsQuery('1');
            return <div>{data?.id}</div>;
          }
        `,
        'frontend/src/app/cats/cats.component.spec.ts': `
          describe('CatsComponent', () => { it('creates', () => expect(true).toBe(true)); });
        `
      };

      const allDiskPaths = [];
      for (const [rel, content] of Object.entries(filesSpec)) {
        const abs = path.join(rootTmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf-8');
        allDiskPaths.push(abs);
      }

      const specClassified = await classifyFile(path.join(rootTmp, 'frontend/src/app/cats/cats.component.spec.ts'), rootTmp);
      expect(specClassified.layer).toBe('test');
      expect(specClassified.parseStatus).toBe('success');

      const analyzable = allDiskPaths
        .filter((p) => !p.endsWith('.spec.ts'))
        .map((p) => ({
          filePath: path.relative(rootTmp, p).replace(/\\/g, '/'),
          codeContent: fs.readFileSync(p, 'utf-8'),
          layer: p.includes('frontend') ? 'frontend' : 'backend'
        }));

      const manifest = [
        ...analyzable.map((a) => ({ relativePath: a.filePath, layer: a.layer, parseStatus: 'success' })),
        specClassified
      ];

      const bp = await ProjectBlueprintExtractor.extractBlueprint(analyzable, manifest, { fileAnalyses: analyzable });

      // 1. Schema without `new`, nested refs, timestamps
      const orderModel = bp.models.find((m) => m.name === 'Order');
      expect(orderModel).toBeDefined();
      expect(orderModel.fields).toEqual(expect.arrayContaining(['user', 'orderItems', 'reviews', 'totalPrice']));
      expect(orderModel.references).toEqual(expect.arrayContaining(['User', 'Product']));
      expect(orderModel.hasTimestamps).toBe(true);

      // 2. Chained router.route('/:id').get().put().delete()
      const productMethods = bp.routes
        .filter((r) => r.path === '/api/products/:id')
        .map((r) => `${r.method}:${r.handlerName}:${r.middlewares.join(',')}`);
      expect(productMethods).toEqual(expect.arrayContaining([
        'GET:getProductById:checkObjectId',
        'PUT:updateProduct:protect,admin,checkObjectId',
        'DELETE:deleteProduct:protect,admin,checkObjectId'
      ]));

      // 3. TS ClassProperty arrow methods
      const ctrlNames = bp.controllers.map((c) => c.name);
      expect(ctrlNames).toEqual(expect.arrayContaining(['BaseCtrl.getAll', 'UserCtrl.login']));
      expect(ctrlNames.some((n) => n.startsWith('[Handler]'))).toBe(false);

      // 4. Case-insensitive model deduplication on controllers
      const addOrderCtrl = bp.controllers.find((c) => c.name === 'addOrderItems');
      expect(addOrderCtrl.modelsReferenced).toEqual(['Order']);

      // 5. RTK Query injectEndpoints + OrderScreen page + .spec.ts excluded
      const orderScreen = bp.frontendPages.find((p) => p.name === 'OrderScreen');
      const ordersSlice = bp.frontendPages.find((p) => p.file.includes('ordersApiSlice'));
      expect(orderScreen).toBeDefined();
      expect(orderScreen.kind).toBe('page');
      expect(ordersSlice.apiCalls).toEqual(expect.arrayContaining(['/api/orders', '/api/orders/:id']));
      expect(bp.frontendPages.some((p) => p.file.includes('.spec.'))).toBe(false);
      expect(bp.summaryCounts.testFiles).toBe(1);

      // 6. Flow naming & OrderScreen stitching cleanly
      const flowNames = bp.featureFlows.map((f) => f.featureName);
      expect(flowNames.join(' | ')).not.toMatch(/Usercontrollerj|Serverj|Usert|Baset|Splat|Inline Management/i);
      const orderFlow = bp.featureFlows.find((f) => f.featureName === 'Order Management');
      expect(orderFlow).toBeDefined();
      expect(orderFlow.frontendFiles).toContain('frontend/src/screens/OrderScreen.jsx');
    } finally {
      fs.rmSync(rootTmp, { recursive: true, force: true });
    }
  });
});
