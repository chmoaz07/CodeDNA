
const AdmZip = require('adm-zip');
const json = (object) => JSON.stringify(object, null, 2);

const mern = {
  'client/vite.config.js': "import { defineConfig } from 'vite';\nexport default defineConfig({ server: { proxy: { '/api': 'http://localhost:4101' } } });",
  'client/package.json': json({ name: 'storefront', dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1', axios: '^1' } }),
  'client/main.jsx': "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { submitOrder } from './orders.js';\nexport function Checkout() {\n  function send() { return submitOrder(); }\n  return <form onSubmit={send}><button>Place order</button></form>;\n}\ncreateRoot(document.getElementById('root')).render(<Checkout />);\n",
  'client/orders.js': "import axios from 'axios';\nconst api = axios.create({ baseURL: '/api' });\nexport function submitOrder() { return api.post('/orders', { quantity: 1 }); }\n",
  'server/package.json': json({ name: 'order-api', dependencies: { express: '^5', mongoose: '^8' } }),
  'server/app.js': "import express from 'express';\nimport apiRouter from './api.js';\nimport mongoose from 'mongoose';\nconst app = express();\napp.use('/api', apiRouter);\nmongoose.connect(process.env.MONGO_URI);\n",
  'server/api.js': "import { Router } from 'express';\nimport orders from './orders.js';\nconst router = Router();\nrouter.use('/orders', orders);\nexport default router;\n",
  'server/orders.js': "import { Router } from 'express';\nimport { createOrder } from './handlers/index.js';\nconst router = Router();\nrouter.post('/', createOrder);\nexport default router;\n",
  'server/handlers/index.js': "export { createOrder } from './orders.js';\n",
  'server/handlers/orders.js': "import { storeOrder } from '../services.js';\nexport async function createOrder(req, res) {\n  const order = await storeOrder(req.body);\n  return res.status(201).json(order);\n}\n",
  'server/services.js': "import { Order } from './model.js';\nexport function storeOrder(data) { return Order.create(data); }\n",
  'server/model.js': "import mongoose from 'mongoose';\nconst orderSchema = new mongoose.Schema({ quantity: { type: Number, required: true } });\nexport const Order = mongoose.model('Order', orderSchema);\n",
  'README.md': '# Storefront\nFictional checkout fixture.',
};
mern['server/app.js'] += 'app.listen(4101);\n';

const meanFrontend = {
  'portal/package.json': json({ name: 'booking-ui', dependencies: { '@angular/core': '^19', '@angular/common': '^19', '@angular/router': '^19' } }),
  'portal/angular.json': json({ projects: { 'booking-ui': { root: '', architect: { serve: { options: { proxyConfig: 'proxy.conf.json' } } } } } }),
  'portal/proxy.conf.json': json({ '/api': { target: 'http://localhost:4102' } }),
  'portal/booking.ts': "import { Component, inject } from '@angular/core';\nimport { BookingService } from './service';\n@Component({ selector: 'booking-page', standalone: true, templateUrl: './booking.html' })\nexport class BookingComponent {\n  readonly service = inject(BookingService);\n  reserve() { return this.service.createBooking(); }\n}\n",
  'portal/booking.html': '<section>\n  <form (ngSubmit)="reserve()">\n    <button>Reserve a room</button>\n  </form>\n</section>\n',
  'portal/service.ts': "import { Injectable, inject } from '@angular/core';\nimport { HttpClient } from '@angular/common/http';\n@Injectable({ providedIn: 'root' })\nexport class BookingService {\n  readonly http = inject(HttpClient);\n  createBooking() { return this.http.post('/api/bookings', { room: 42 }); }\n}\n",
  'portal/routes.ts': "import { Routes } from '@angular/router';\nimport { BookingComponent } from './booking';\nexport const routes: Routes = [{ path: 'book', component: BookingComponent }];\n",
  'portal/main.ts': "import { bootstrapApplication } from '@angular/platform-browser';\nimport { BookingComponent } from './booking';\nbootstrapApplication(BookingComponent);\n"
};

const mean = {
  ...meanFrontend,
  'booking-api/package.json': json({ name: 'booking-api', dependencies: { express: '^4', mongodb: '^6' } }),
  'booking-api/index.cjs': "const express = require('express');\nconst routes = require('./routes.cjs');\nconst { MongoClient } = require('mongodb');\nconst app = express();\napp.use('/api', routes);\nconst client = new MongoClient(process.env.MONGO_URI);\nclient.connect();\n",
  'booking-api/routes.cjs': "const { Router } = require('express');\nconst { book } = require('./controller.cjs');\nconst router = Router();\nrouter.post('/bookings', book);\nmodule.exports = router;\n",
  'booking-api/controller.cjs': "const { MongoClient } = require('mongodb');\nconst client = new MongoClient(process.env.MONGO_URI);\nconst db = client.db('rooms');\nconst bookings = db.collection('bookings');\nexports.book = async (req, res) => {\n  const result = await bookings.insertOne(req.body);\n  return res.status(201).json({ id: result.insertedId });\n};\n",
};
mean['booking-api/index.cjs'] += 'app.listen(4102);\n';

const workspace = {
  ...Object.fromEntries(Object.entries(mern).map(([p, text]) => [
    p.replace(/^client\//, 'units/storefront/').replace(/^server\//, 'services/purchase/'), text
  ])),
  'package.json': json({ name: 'commerce-workspace', private: true, workspaces: ['units/*', 'services/*', 'packages/*'] }),
  'packages/contracts/package.json': json({ name: '@demo/contracts', main: 'index.ts' }),
  'packages/contracts/index.ts': 'export const orderResource = "/orders";',
  'services/purchase/tsconfig.json': json({ compilerOptions: { baseUrl: '.', paths: { '@controllers/*': ['handlers/*'] } } }),
};
workspace['units/storefront/orders.js'] = workspace['units/storefront/orders.js']
  .replace("import axios", "import { orderResource } from '@demo/contracts';\nimport axios")
  .replace("'/orders'", 'orderResource');
workspace['services/purchase/orders.js'] = workspace['services/purchase/orders.js']
  .replace("'./handlers/index.js'", "'@controllers/index'");

const moduleMean = {
  ...mean,
  'portal/main.ts': "import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';\nimport { AppModule } from './app.module';\nplatformBrowserDynamic().bootstrapModule(AppModule);\n",
  'portal/app.module.ts': "import { NgModule } from '@angular/core';\nimport { BookingComponent } from './booking';\n@NgModule({ declarations: [BookingComponent], bootstrap: [BookingComponent] })\nexport class AppModule {}\n",
  'portal/booking.ts': mean['portal/booking.ts'].replace('standalone: true, ', '')
    .replace('readonly service = inject(BookingService);', 'constructor(private service: BookingService) {}')
};

const typescript = {
  ...mern,
  'server/orders.ts': mern['server/orders.js'].replace('createOrder }', 'createOrder }'),
  'client/main.tsx': mern['client/main.jsx'].replace('function send()', 'function send(): Promise<unknown>'),
};
delete typescript['server/orders.js'];
delete typescript['client/main.jsx'];

const dynamic = { ...mern, 'client/orders.js': mern['client/orders.js'].replace("'/orders'", 'window.checkoutEndpoint') };
const ignored = { ...mean, 'portal/unassociated.html': '<button (click)="ghost()">Unused</button>', 'dist/generated.js': 'invalid source [',
  'portal/.env': 'FIXTURE_MARKER=never-retain', 'vendor/data.js': 'const no = "vendor";' };
const backendOnly = Object.fromEntries(Object.entries(mern).filter(([p]) => p.startsWith('server/')));
const withoutDatabase = {
  ...mern,
  'server/app.js': mern['server/app.js'].replace("import mongoose from 'mongoose';\n", '').replace('mongoose.connect(process.env.MONGO_URI);\n', ''),
  'server/model.js': 'export const Order = {};',
  'server/package.json': json({ dependencies: { express: '^5' } }),
};

const fixtures = {
  mern, mean, workspace, moduleMean, typescript, dynamic, ignored,
  reactOnly: Object.fromEntries(Object.entries(mern).filter(([p]) => p.startsWith('client/'))),
  angularOnly: meanFrontend,
  backendOnly, withoutDatabase,
  unsupported: { 'service/main.py': 'from django import setup\nsetup()\n', 'service/requirements.txt': 'django\n' },
  nextOnly: {
    'package.json': json({ dependencies: { next: '^15', react: '^19' } }),
    'app/page.jsx': "import React from 'react';\nimport Link from 'next/link';\nexport default function Catalog() { return <Link href='/'>Catalog</Link>; }"
  },
  empty: { 'package.json': json({ dependencies: { react: '*', express: '*', mongoose: '*' } }) },
  unrelated: { ...mern, 'client/orders.js': mern['client/orders.js'].replace("'/orders'", "'/catalog'") },
  malformed: { ...mean, 'portal/booking.ts': 'export class BookingComponent { this source is not valid' }
};

const FIXED_ZIP_TIME = new Date(Date.UTC(2025, 0, 1, 0, 0, 0));

function toZip(files, prefix = '') {
  const zip = new AdmZip();
  for (const filePath of Object.keys(files).sort()) {
    zip.addFile(prefix + filePath, Buffer.from(files[filePath]));
  }
  for (const entry of zip.getEntries()) {
    entry.header.time = FIXED_ZIP_TIME;
  }
  return zip.toBuffer();
}

module.exports = { fixtures, toZip };
