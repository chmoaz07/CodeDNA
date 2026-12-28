const fs = require('node:fs');
const path = require('node:path');
const { toZip } = require('../phase1/projects');

function loadDirectoryFiles(dir) {
  const out = {};
  (function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else out[path.relative(dir, abs).replace(/\\/g, '/')] = fs.readFileSync(abs, 'utf8');
    }
  })(dir);
  return out;
}

const cleanMernDir = path.resolve(__dirname, '../benchmarks/clean-mern-shop');

const corpus = {
  // C01: Standard MERN JavaScript baseline with Redux createAsyncThunk & route middleware
  'c01-clean-mern-shop': loadDirectoryFiles(cleanMernDir),

  // C02: MEAN TypeScript with Constructor DI + inject(HttpClient) + proxy.conf.json + Express TS
  'c02-mean-clinic-di': {
    'package.json': JSON.stringify({
      name: 'mean-clinic-di',
      scripts: { start: 'ng serve', build: 'ng build' },
      dependencies: {
        '@angular/core': '^18.2.0',
        '@angular/common': '^18.2.0',
        express: '^4.19.2',
        mongodb: '^6.8.0'
      }
    }),
    'angular.json': JSON.stringify({
      projects: {
        clinic: {
          architect: { serve: { options: { proxyConfig: 'proxy.conf.json' } } }
        }
      }
    }),
    'proxy.conf.json': JSON.stringify({ '/api': { target: 'http://127.0.0.1:4200' } }),
    'src/app/services/booking.service.ts': `
      import { Injectable, inject } from '@angular/core';
      import { HttpClient } from '@angular/common/http';

      export interface BookingPayload { patient: string; slot: string; }

      @Injectable({ providedIn: 'root' })
      export class BookingService {
        private readonly http = inject(HttpClient);
        listBookings() {
          return this.http.get('/api/bookings');
        }
        createBooking(payload: BookingPayload) {
          return this.http.post('/api/bookings', payload);
        }
      }
    `,
    'src/app/clinic-booking.component.ts': `
      import { Component } from '@angular/core';
      import { BookingService } from './services/booking.service';

      @Component({ selector: 'app-clinic-booking', templateUrl: './clinic-booking.component.html' })
      export class ClinicBookingComponent {
        constructor(private readonly bookingApi: BookingService) {}
        load() {
          return this.bookingApi.listBookings();
        }
        submitBooking(patient: string) {
          return this.bookingApi.createBooking({ patient, slot: '09:00' });
        }
      }
    `,
    'src/app/clinic-booking.component.html': `
      <section>
        <button (click)="load()">Refresh Slots</button>
        <form (ngSubmit)="submitBooking('Ali')">
          <button type="submit">Book Appointment</button>
        </form>
      </section>
    `,
    'server/database.ts': `
      import { MongoClient } from 'mongodb';
      const client = new MongoClient(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/clinic');
      export const db = client.db('clinic');
    `,
    'server/middleware/auth.ts': `
      export function requireClinicAuth(req: any, res: any, next: any) {
        if (!req.user) return res.status(401).json({ message: 'Unauthorized' });
        next();
      }
    `,
    'server/controllers/booking.controller.ts': `
      import { db } from '../database';
      export async function listBookings(_req: any, res: any) {
        const rows = await db.collection('bookings').find().toArray();
        res.json({ bookings: rows });
      }
      export async function createBooking(req: any, res: any) {
        const created = await db.collection('bookings').insertOne(req.body);
        res.status(201).json(created);
      }
    `,
    'server/index.ts': `
      import express, { Router } from 'express';
      import { listBookings, createBooking } from './controllers/booking.controller';
      import { requireClinicAuth } from './middleware/auth';

      const app = express();
      const router = Router();
      router.get('/', listBookings);
      router.post('/', requireClinicAuth, createBooking);
      app.use('/api/bookings', router);
      app.listen(4200);
    `
  },

  // C03: Talk-A-Tive-inspired split MERN chat with env baseURL axios.create + helper wrapper + nested router + external Cloudinary
  'c03-mern-chat-env-axios': {
    'package.json': JSON.stringify({
      name: 'chat-monorepo',
      dependencies: {
        express: '^4.18.2',
        mongoose: '^8.1.0',
        'express-async-handler': '^1.2.0',
        'socket.io': '^4.7.2'
      }
    }),
    'frontend/package.json': JSON.stringify({
      name: 'chat-client',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.7', 'socket.io-client': '^4.7.2' }
    }),
    'frontend/vite.config.js': `
      export default { server: { port: 5173 } };
    `,
    'frontend/src/api/client.js': `
      import axios from 'axios';
      export const apiClient = axios.create({
        baseURL: import.meta.env.VITE_API_URL,
        withCredentials: true
      });
    `,
    'frontend/src/api/chatApi.js': `
      import { apiClient } from './client';
      export async function accessChatRequest(userId) {
        const { data } = await apiClient.post('/api/chat', { userId });
        return data;
      }
      export async function renameGroupRequest(chatId, chatName) {
        const { data } = await apiClient.put('/api/chat/rename', { chatId, chatName });
        return data;
      }
    `,
    'frontend/src/components/ChatSidebar.jsx': `
      import React from 'react';
      import axios from 'axios';
      import { accessChatRequest, renameGroupRequest } from '../api/chatApi';

      export function ChatSidebar() {
        const openChat = async () => accessChatRequest('user-42');
        const rename = async () => renameGroupRequest('chat-9', 'Architecture Room');
        const uploadAvatar = async () => axios.post('https://api.cloudinary.com/v1_1/demo/image/upload', {});
        return (
          <div>
            <button onClick={openChat}>Open Chat</button>
            <button onClick={rename}>Rename Room</button>
            <button onClick={uploadAvatar}>Upload Avatar</button>
          </div>
        );
      }
    `,
    'backend/models/Chat.js': `
      const mongoose = require('mongoose');
      module.exports = mongoose.model('Chat', new mongoose.Schema({ chatName: String, users: Array }));
    `,
    'backend/controllers/chatController.js': `
      const asyncHandler = require('express-async-handler');
      const Chat = require('../models/Chat');

      const accessChat = asyncHandler(async (req, res) => {
        const created = await Chat.create({ chatName: 'direct', users: [req.body.userId] });
        res.status(200).json(created);
      });

      const renameGroup = asyncHandler(async (req, res) => {
        const updated = await Chat.findByIdAndUpdate(req.body.chatId, { chatName: req.body.chatName }, { new: true });
        res.json(updated);
      });

      module.exports = { accessChat, renameGroup };
    `,
    'backend/routes/chatRoutes.js': `
      const express = require('express');
      const { accessChat, renameGroup } = require('../controllers/chatController');
      const router = express.Router();
      router.route('/').post(accessChat);
      router.route('/rename').put(renameGroup);
      module.exports = router;
    `,
    'backend/server.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const chatRoutes = require('./routes/chatRoutes');
      const app = express();
      app.use('/api/chat', chatRoutes);
      mongoose.connect(process.env.MONGO_URI);
      const server = app.listen(process.env.PORT || 5000);
      require('socket.io')(server, { cors: { origin: 'http://localhost:5173' } });
    `
  },

  // C04: Layered JS MERN with Multi-Hop Controller -> Service -> Repository DI classes WITHOUT this.model
  'c04-layered-di-service-repo': {
    'client/package.json': JSON.stringify({
      name: 'orders-ui',
      proxy: 'http://127.0.0.1:4300',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
    }),
    'client/src/OrdersPanel.jsx': `
      import React from 'react';
      import axios from 'axios';
      export default function OrdersPanel() {
        const load = () => axios.get('/api/orders');
        const submit = () => axios.post('/api/orders', { sku: 'A-10' });
        return (
          <div>
            <button onClick={load}>Load Orders</button>
            <button onClick={submit}>Place Order</button>
          </div>
        );
      }
    `,
    'server/package.json': JSON.stringify({
      name: 'orders-api',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'server/models/Order.js': `
      const mongoose = require('mongoose');
      module.exports = mongoose.model('Order', new mongoose.Schema({ sku: String, status: String }));
    `,
    'server/repositories/orderRepository.js': `
      class OrderRepository {
        constructor(orderEntity) {
          this.entity = orderEntity;
        }
        async insert(doc) {
          return this.entity.create(doc);
        }
        async findAll() {
          return this.entity.find({});
        }
      }
      module.exports = OrderRepository;
    `,
    'server/services/orderService.js': `
      class OrderService {
        constructor(orderRepository) {
          this.repo = orderRepository;
        }
        async placeOrder(payload) {
          return this.repo.insert({ sku: payload.sku, status: 'PLACED' });
        }
        async getOrders() {
          return this.repo.findAll();
        }
      }
      module.exports = OrderService;
    `,
    'server/controllers/orderController.js': `
      class OrderController {
        constructor(orderService) {
          this.orderService = orderService;
        }
        async createOrder(req, res) {
          const order = await this.orderService.placeOrder(req.body);
          return res.status(201).json(order);
        }
        async listOrders(_req, res) {
          const list = await this.orderService.getOrders();
          return res.json(list);
        }
      }
      module.exports = OrderController;
    `,
    'server/routes/orderRoutes.js': `
      const express = require('express');
      const Order = require('../models/Order');
      const OrderRepository = require('../repositories/orderRepository');
      const OrderService = require('../services/orderService');
      const OrderController = require('../controllers/orderController');

      const repo = new OrderRepository(Order);
      const svc = new OrderService(repo);
      const controller = new OrderController(svc);
      const router = express.Router();
      router.get('/', controller.listOrders.bind(controller));
      router.post('/', controller.createOrder.bind(controller));
      module.exports = router;
    `,
    'server/app.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const orderRoutes = require('./routes/orderRoutes');
      const app = express();
      app.use('/api/orders', orderRoutes);
      mongoose.connect(process.env.MONGO_URI);
      app.listen(4300);
    `
  },

  // C05: Full-Stack TS MERN with JSONC tsconfig comments, extends, @/* path aliases, Vite alias & barrel re-exports
  'c05-ts-aliases-vite-reexport': {
    'package.json': JSON.stringify({
      name: 'ts-workspace',
      workspaces: ['client', 'server']
    }),
    'tsconfig.base.json': `{
      // Base TS configuration with comments and trailing comma
      "compilerOptions": {
        "target": "ES2022",
      },
    }`,
    'client/package.json': JSON.stringify({
      name: '@ws/client',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
    }),
    'client/tsconfig.json': `{
      "extends": "../tsconfig.base.json",
      // JSONC comments + trailing commas must parse cleanly
      "compilerOptions": {
        "baseUrl": ".",
        "paths": {
          "@/*": ["src/*"],
          "@api/*": ["src/api/*"],
        },
      },
    }`,
    'client/vite.config.ts': `
      import path from 'node:path';
      export default {
        resolve: {
          alias: {
            '@shared': path.resolve(__dirname, 'src/shared')
          }
        },
        server: { proxy: { '/api': 'http://127.0.0.1:4400' } }
      };
    `,
    'client/src/shared/endpoints.ts': `
      export const TASKS_ENDPOINT = '/api/tasks';
    `,
    'client/src/api/tasks.client.ts': `
      import axios from 'axios';
      import { TASKS_ENDPOINT } from '@shared/endpoints';

      export function fetchTasks() {
        return axios.get(TASKS_ENDPOINT);
      }
      export function createTask(title: string) {
        return axios.post(TASKS_ENDPOINT, { title });
      }
    `,
    'client/src/api/index.ts': `
      export * from './tasks.client';
    `,
    'client/src/pages/TasksPage.tsx': `
      import React from 'react';
      import { fetchTasks, createTask } from '@api/index';

      export function TasksPage() {
        const reload = () => fetchTasks();
        const add = () => createTask('Document AST aliases');
        return (
          <main>
            <button onClick={reload}>Load Tasks</button>
            <button onClick={add}>Create Task</button>
          </main>
        );
      }
    `,
    'server/package.json': JSON.stringify({
      name: '@ws/server',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'server/tsconfig.json': `{
      // Server JSONC path mapping
      "compilerOptions": {
        "baseUrl": "src",
        "paths": {
          "@models/*": ["models/*"],
          "@controllers/*": ["controllers/*"],
        }
      }
    }`,
    'server/src/models/Task.ts': `
      import mongoose from 'mongoose';
      export const TaskModel = mongoose.model('Task', new mongoose.Schema({ title: String }));
    `,
    'server/src/controllers/task.handlers.ts': `
      import { TaskModel } from '@models/Task';
      export async function getAllTasks(_req: any, res: any) {
        const list = await TaskModel.find({});
        res.json(list);
      }
      export async function addTask(req: any, res: any) {
        const created = await TaskModel.create(req.body);
        res.status(201).json(created);
      }
    `,
    'server/src/controllers/index.ts': `
      export { getAllTasks, addTask } from './task.handlers';
    `,
    'server/src/index.ts': `
      import express, { Router } from 'express';
      import { getAllTasks, addTask } from '@controllers/index';
      const app = express();
      const tasksRouter = Router();
      tasksRouter.get('/', getAllTasks);
      tasksRouter.post('/', addTask);
      app.use('/api/tasks', tasksRouter);
      app.listen(4400);
    `
  },

  // C06: CRA React env-configured axios.create({ baseURL: process.env.REACT_APP_* }) + nested router & mounted middleware
  'c06-env-axios-nested-middleware': {
    'frontend/package.json': JSON.stringify({
      name: 'billing-ui',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
    }),
    'frontend/src/api/http.js': `
      import axios from 'axios';
      const http = axios.create({ baseURL: process.env.REACT_APP_API_URL });
      export default http;
    `,
    'frontend/src/api/invoices.js': `
      import http from './http';
      export const fetchInvoices = () => http.get('/api/v1/invoices');
      export const payInvoice = (id) => http.post(\`/api/v1/invoices/\${id}/pay\`, { paid: true });
    `,
    'frontend/src/BillingView.jsx': `
      import React from 'react';
      import { fetchInvoices, payInvoice } from './api/invoices';
      export default function BillingView() {
        const load = () => fetchInvoices();
        const pay = () => payInvoice('inv_77');
        return (
          <section>
            <button onClick={load}>Invoices</button>
            <button onClick={pay}>Pay Now</button>
          </section>
        );
      }
    `,
    'backend/package.json': JSON.stringify({
      name: 'billing-api',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'backend/models/Invoice.js': `
      const mongoose = require('mongoose');
      module.exports = mongoose.model('Invoice', new mongoose.Schema({ paid: Boolean }));
    `,
    'backend/middleware/guards.js': `
      function authenticate(req, res, next) {
        if (!req.user) return res.status(401).json({ error: 'Auth required' });
        next();
      }
      function validatePayment(req, res, next) {
        if (!req.body) return res.status(400).json({ error: 'Body required' });
        next();
      }
      module.exports = { authenticate, validatePayment };
    `,
    'backend/services/invoiceService.js': `
      const Invoice = require('../models/Invoice');
      async function listAll() {
        return Invoice.find({});
      }
      async function markPaid(id) {
        return Invoice.findOneAndUpdate({ _id: id }, { paid: true });
      }
      module.exports = { listAll, markPaid };
    `,
    'backend/controllers/invoiceController.js': `
      const invoiceService = require('../services/invoiceService');
      async function listInvoices(_req, res) {
        res.json(await invoiceService.listAll());
      }
      async function payInvoiceHandler(req, res) {
        res.json(await invoiceService.markPaid(req.params.id));
      }
      module.exports = { listInvoices, payInvoiceHandler };
    `,
    'backend/routes/invoiceRoutes.js': `
      const express = require('express');
      const { validatePayment } = require('../middleware/guards');
      const { listInvoices, payInvoiceHandler } = require('../controllers/invoiceController');
      const router = express.Router();
      router.get('/', listInvoices);
      router.post('/:id/pay', validatePayment, payInvoiceHandler);
      module.exports = router;
    `,
    'backend/routes/apiRouter.js': `
      const express = require('express');
      const { authenticate } = require('../middleware/guards');
      const invoiceRoutes = require('./invoiceRoutes');
      const api = express.Router();
      api.use('/invoices', authenticate, invoiceRoutes);
      module.exports = api;
    `,
    'backend/server.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const apiRouter = require('./routes/apiRouter');
      const app = express();
      app.use('/api/v1', apiRouter);
      mongoose.connect(process.env.MONGO_URI);
      app.listen(process.env.PORT || 5050);
    `
  },

  // C07: CommonJS spread barrel module.exports = { ...require(...) } + functional service -> native Mongo driver
  'c07-cjs-spread-multi-hop': {
    'client/package.json': JSON.stringify({
      name: 'support-ui',
      proxy: 'http://127.0.0.1:4500',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' }
    }),
    'client/src/Tickets.jsx': `
      import React from 'react';
      export function Tickets() {
        const list = () => fetch('/api/tickets');
        const submit = () => fetch('/api/tickets', { method: 'POST', body: '{}' });
        return <div><button onClick={list}>List</button><button onClick={submit}>Open Ticket</button></div>;
      }
    `,
    'server/package.json': JSON.stringify({
      name: 'support-api',
      dependencies: { express: '^4.18.2', mongodb: '^6.6.0' }
    }),
    'server/db.js': `
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(process.env.MONGO_URI);
      module.exports = client.db('support');
    `,
    'server/services/ticketService.js': `
      const db = require('../db');
      async function readTickets() {
        return db.collection('tickets').find().toArray();
      }
      async function openTicket(payload) {
        return db.collection('tickets').insertOne(payload);
      }
      module.exports = { readTickets, openTicket };
    `,
    'server/controllers/ticketHandlers.js': `
      const ticketService = require('../services/ticketService');
      async function listTickets(_req, res) {
        res.json(await ticketService.readTickets());
      }
      async function createTicket(req, res) {
        res.status(201).json(await ticketService.openTicket(req.body));
      }
      module.exports = { listTickets, createTicket };
    `,
    'server/controllers/index.js': `
      module.exports = {
        ...require('./ticketHandlers')
      };
    `,
    'server/index.js': `
      const express = require('express');
      const { listTickets, createTicket } = require('./controllers');
      const app = express();
      const router = express.Router();
      router.get('/', listTickets);
      router.post('/', createTicket);
      app.use('/api/tickets', router);
      app.listen(4500);
    `
  },

  // C08: Modern Angular standalone signals + rxResource/inject + environment config + Express TS router
  'c08-mean-modern-signals-rx': {
    'package.json': JSON.stringify({
      name: 'mean-shipments',
      dependencies: {
        '@angular/core': '^19.1.0',
        '@angular/common': '^19.1.0',
        express: '^4.19.2',
        mongoose: '^8.2.0'
      }
    }),
    'src/environments/environment.ts': `
      export const environment = { apiUrl: '' };
    `,
    'src/app/services/shipment.service.ts': `
      import { Injectable, inject } from '@angular/core';
      import { HttpClient } from '@angular/common/http';
      import { environment } from '../../environments/environment';

      @Injectable({ providedIn: 'root' })
      export class ShipmentService {
        private http = inject(HttpClient);
        getAll() {
          return this.http.get(environment.apiUrl + '/api/shipments');
        }
        dispatch(trackingCode: string) {
          return this.http.post(\`\${environment.apiUrl}/api/shipments\`, { trackingCode });
        }
      }
    `,
    'src/app/shipments.component.ts': `
      import { Component, inject, signal } from '@angular/core';
      import { rxResource } from '@angular/core/rxjs-interop';
      import { ShipmentService } from './services/shipment.service';

      @Component({ selector: 'app-shipments', templateUrl: './shipments.component.html' })
      export class ShipmentsComponent {
        private readonly shipmentService = inject(ShipmentService);
        readonly filter = signal('ALL');
        readonly shipmentsResource = rxResource({
          request: () => this.filter(),
          loader: () => this.shipmentService.getAll()
        });
        createShipment() {
          return this.shipmentService.dispatch('TRK-901');
        }
      }
    `,
    'src/app/shipments.component.html': `
      <div>
        <button (click)="shipmentsResource.reload()">Reload</button>
        <button (click)="createShipment()">Dispatch</button>
      </div>
    `,
    'server/models/shipment.model.ts': `
      import mongoose from 'mongoose';
      export const Shipment = mongoose.model('Shipment', new mongoose.Schema({ trackingCode: String }));
    `,
    'server/routes/shipment.routes.ts': `
      import { Router } from 'express';
      import { Shipment } from '../models/shipment.model';
      const router = Router();
      router.get('/', async (_req, res) => res.json(await Shipment.find({})));
      router.post('/', async (req, res) => res.status(201).json(await Shipment.create(req.body)));
      export default router;
    `,
    'server/app.ts': `
      import express from 'express';
      import shipmentRoutes from './routes/shipment.routes';
      const app = express();
      app.use('/api/shipments', shipmentRoutes);
      app.listen(4600);
    `
  },

  // C09: Enterprise RTK Query + router.route chaining + admin middleware
  'c09-enterprise-rtk-crud': {
    'client/package.json': JSON.stringify({
      name: 'catalog-ui',
      proxy: 'http://127.0.0.1:4700',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', '@reduxjs/toolkit': '^2.2.0' }
    }),
    'client/src/api/catalogApi.js': `
      import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
      export const catalogApi = createApi({
        baseQuery: fetchBaseQuery({ baseUrl: '' }),
        endpoints: (builder) => ({
          getCatalog: builder.query({ query: () => '/api/catalog' }),
          addCatalogItem: builder.mutation({ query: (body) => ({ url: '/api/catalog', method: 'POST', body }) })
        })
      });
      export const { useGetCatalogQuery, useAddCatalogItemMutation } = catalogApi;
    `,
    'client/src/CatalogPage.jsx': `
      import React from 'react';
      import { useGetCatalogQuery, useAddCatalogItemMutation } from './api/catalogApi';
      export default function CatalogPage() {
        useGetCatalogQuery();
        const [addItem] = useAddCatalogItemMutation();
        const handleCreate = () => addItem({ name: 'SSD' });
        return <form onSubmit={handleCreate}><button type="submit">Add Item</button></form>;
      }
    `,
    'server/package.json': JSON.stringify({
      name: 'catalog-api',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'server/models/CatalogItem.js': `
      const mongoose = require('mongoose');
      module.exports = mongoose.model('CatalogItem', new mongoose.Schema({ name: String }));
    `,
    'server/middleware/requireAdmin.js': `
      module.exports = function requireAdmin(req, res, next) {
        if (req.user?.role !== 'admin') return res.status(403).end();
        next();
      };
    `,
    'server/index.js': `
      const express = require('express');
      const CatalogItem = require('./models/CatalogItem');
      const requireAdmin = require('./middleware/requireAdmin');
      const app = express();
      const router = express.Router();
      router.route('/')
        .get(async (_req, res) => res.json(await CatalogItem.find({})))
        .post(requireAdmin, async (req, res) => res.status(201).json(await CatalogItem.create(req.body)));
      app.use('/api/catalog', router);
      app.listen(4700);
    `
  },

  // C10: Negative non-fabrication boundary (dynamic runtime URL + ambiguous dual multi-port services without proxy)
  'c10-ambiguous-non-fabrication': {
    'client/package.json': JSON.stringify({
      name: 'ambiguous-ui',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
    }),
    'client/src/App.jsx': `
      import React from 'react';
      import axios from 'axios';
      export default function App({ dynamicTarget }) {
        const sendDynamic = () => axios.post(dynamicTarget, { a: 1 });
        const loadAmbiguous = () => axios.get('/api/items');
        return (
          <div>
            <button onClick={sendDynamic}>Dynamic</button>
            <button onClick={loadAmbiguous}>Load Items</button>
          </div>
        );
      }
    `,
    'services/a/package.json': JSON.stringify({
      name: 'svc-a',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'services/a/index.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const ItemA = mongoose.model('ItemA', new mongoose.Schema({ name: String }));
      const app = express();
      app.get('/api/items', async (_req, res) => res.json(await ItemA.find({})));
      app.listen(5001);
    `,
    'services/b/package.json': JSON.stringify({
      name: 'svc-b',
      dependencies: { express: '^4.18.2', mongoose: '^8.0.0' }
    }),
    'services/b/index.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const ItemB = mongoose.model('ItemB', new mongoose.Schema({ name: String }));
      const app = express();
      app.get('/api/items', async (_req, res) => res.json(await ItemB.find({})));
      app.listen(5002);
    `
  },

  // C11: Intentionally partial project (React + Express routes with NO database package/model)
  'c11-partial-no-database': {
    'client/package.json': JSON.stringify({
      name: 'feedback-ui',
      proxy: 'http://127.0.0.1:4800',
      dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
    }),
    'client/src/FeedbackForm.jsx': `
      import React from 'react';
      import axios from 'axios';
      export default function FeedbackForm() {
        const submit = () => axios.post('/api/feedback', { text: 'Clean layout' });
        return <form onSubmit={submit}><button type="submit">Send</button></form>;
      }
    `,
    'server/package.json': JSON.stringify({
      name: 'feedback-api',
      dependencies: { express: '^4.18.2' }
    }),
    'server/index.js': `
      const express = require('express');
      const app = express();
      app.post('/api/feedback', (req, res) => res.status(202).json({ received: true }));
      app.listen(4800);
    `
  },

  // C12: Intentionally unsupported non-MERN/MEAN Python Flask codebase
  'c12-unsupported-python-flask': {
    'requirements.txt': 'flask==3.0.0\nsqlalchemy==2.0.0\n',
    'app.py': `
      from flask import Flask, jsonify
      app = Flask(__name__)
      @app.route('/api/health')
      def health():
          return jsonify({'status': 'ok'})
    `,
    'templates/index.html': '<!doctype html><html><body><h1>Health</h1></body></html>'
  }
};

module.exports = { corpus, toZip };
