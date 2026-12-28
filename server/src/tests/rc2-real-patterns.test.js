const {analyze}=require('../services/ProjectIntelligence/analyzer');
const {intakeLimits}=require('../services/ProjectIntelligence/policy');
const {readiness}=require('../services/AssessmentRubric/evidence');
const {fixtures,toZip}=require('./fixtures/phase1/projects');
const run=files=>analyze(toZip(files),{type:'zip'},intakeLimits({}),()=>{},undefined,{quality:true});
test('links provenance-verified RTK Query hooks and mutation triggers through a CRA proxy and an assigned Express route builder',async()=>{
 const files={...fixtures.mern,
  'client/package.json':JSON.stringify({name:'portal',proxy:'http://localhost:4101',dependencies:{react:'18','react-scripts':'5','@reduxjs/toolkit':'2'}}),
  'client/main.jsx':"import React from 'react';import {createRoot} from 'react-dom/client';import {useReadQuery,useWriteMutation} from './hooks';function useFakeQuery(){} export function Checkout(){useReadQuery();useFakeQuery();const [submit]=useWriteMutation();function send(){submit({});}return <form onSubmit={send}/>;}createRoot(document.getElementById('root')).render(<Checkout/>);",
  'client/hooks.js':"import {createApi,fetchBaseQuery} from '@reduxjs/toolkit/query/react';import {BASE} from './constants';const api=createApi({baseQuery:fetchBaseQuery({baseUrl:''}),endpoints:b=>({})});const injected=api.injectEndpoints({endpoints:b=>({read:b.query({query:()=>BASE}),write:b.mutation({query:()=>({url:BASE,method:'POST'})})})});export const {useReadQuery,useWriteMutation}=injected;",
  'client/constants.js':"export const BASE='/api/orders';",
  'server/orders.js':"import {Router} from 'express';import {createOrder} from './handlers/index.js';const router=Router();const route=router.route('/');route.get(createOrder).post(createOrder);export default router;"
 };
 delete files['client/vite.config.js'];delete files['client/orders.js'];
 const r=await run(files);
 expect(r.compatibility.stack).toBe('MERN');
 expect(r.featureFlows.filter(f=>f.status==='RESOLVED').map(f=>f.name).sort()).toEqual(['GET /api/orders','POST /api/orders']);
 expect(r.entities.filter(e=>e.kind==='http_request')).toHaveLength(2);
 expect(r.relationships.filter(e=>e.type==='references_request_definition')).toHaveLength(2);
});
test('connects inline async handlers to a native collection awaited from an imported database handle',async()=>{
 const files={...fixtures.mern,
  'server/database.js':"import {MongoClient} from 'mongodb'; const client=new MongoClient(process.env.MONGO_URI);const db=client.db('shop');export default db;",
  'server/orders.js':"import {Router} from 'express';import db from './database.js';const router=Router();router.post('/',async(req,res)=>{const orders=await db.collection('orders');const saved=await orders.insertOne(req.body);res.json(saved);});export default router;"
 };
 const r=await run(files);
 expect(r.featureFlows.some(f=>f.name==='POST /api/orders'&&f.status==='RESOLVED')).toBe(true);
 expect(r.entities.some(x=>x.kind==='mongo_operation'&&x.symbol==='insertOne')).toBe(true);
});
test('leaves an unrelated API unlinked and scopes partial quality eligibility to the current policy',async()=>{
 const files={...fixtures.mern};
 delete files['client/vite.config.js'];
 const r=await run(files);
 expect(r.compatibility.status).toBe('INSUFFICIENT_EVIDENCE');
 expect(r.featureFlows.filter(f=>f.status==='RESOLVED')).toHaveLength(0);
 const now=readiness(r,r.quality,'codedna.assessment-evidence/3'),old=readiness(r,r.quality,'codedna.assessment-evidence/2');
 expect(now.find(x=>x.criterionId==='PQ-02').status).toBe('ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION');
 expect(old.every(x=>x.status==='INSUFFICIENT_EVIDENCE')).toBe(true);
 expect(now.filter(x=>x.status==='ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION')).toHaveLength(1);
});
