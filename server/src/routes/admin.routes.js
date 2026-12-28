/**
 * @file src/routes/admin.routes.js
 * @description Express router for Platform Administration (`/api/admin/*`).
 */
'use strict';

const express = require('express');
const { protect, restrictTo } = require('../middleware/auth.middleware');
const adminController = require('../controllers/admin.controller');

const router = express.Router();

// Strictly protect ALL admin routes and allow ONLY role === 'admin' (Evaluators receive 403)
router.use(protect, restrictTo('admin'));

router.get('/overview', adminController.getOverview);

router.get('/users', adminController.listUsers);
router.post('/users', adminController.createUser);
router.patch('/users/:id/status', adminController.updateUserStatus);
router.delete('/users/:id', adminController.deleteUser);

router.get('/audits', adminController.listAudits);
router.post('/audits/cleanup', adminController.cleanupAudits);
router.patch('/audits/:id/revoke-share', adminController.revokeShareLink);
router.delete('/audits/:id', adminController.deleteAudit);

module.exports = router;
