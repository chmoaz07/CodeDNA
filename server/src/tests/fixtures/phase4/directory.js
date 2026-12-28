const { fixtures } = require('../phase1/projects');

const source = {
  'client/vite.config.js':fixtures.mern['client/vite.config.js'],
  'client/package.json':JSON.stringify({name:'employee-directory',dependencies:{react:'^18','react-dom':'^18',axios:'^1'}}),
  'client/main.jsx':`import React from 'react';
import { createRoot } from 'react-dom/client';
import { findEmployees, changeTeam } from './directory.js';
function EmployeeDirectory() {
  const [query,setQuery] = React.useState('');
  const [rows,setRows] = React.useState([]);
  function search(event) {
    event.preventDefault();
    return findEmployees(query).then(response => setRows(response.data));
  }
  function assign(id) {
    return changeTeam(id,'Operations').then(response => setRows(response.data));
  }
  return <section>
    <form onSubmit={search}>
      <label>Name<input value={query} onChange={event=>setQuery(event.target.value)} /></label>
      <button>Find employees</button>
    </form>
    {rows.map(person=><button key={person._id} onClick={()=>assign(person._id)}>Assign {person.name} to Operations</button>)}
  </section>;
}
createRoot(document.getElementById('root')).render(<EmployeeDirectory />);
`,
  'client/directory.js':`import axios from 'axios';
const api = axios.create({baseURL:'/api'});
export function findEmployees(name) { return api.get('/employees',{params:{name}}); }
export function changeTeam(id,team) { return api.patch(\`/employees/\${id}\`,{team}); }
`,
  'server/package.json':JSON.stringify({name:'employee-directory-api',dependencies:{express:'^5',mongoose:'^8'}}),
  'server/app.js':`import express from 'express';
import mongoose from 'mongoose';
import employees from './employees.js';
const app = express();
app.use(express.json());
app.use('/api/employees',employees);
mongoose.connect(process.env.MONGO_URI);
app.listen(4101);
`,
  'server/employees.js':`import { Router } from 'express';
import { Employee } from './model.js';
const router = Router();
router.get('/',async function searchEmployees(req,res) {
  const employees = await Employee.find({name:String(req.query.name || '')});
  return res.json(employees);
});
router.patch('/:id',async function assignTeam(req,res) {
  if (typeof req.body.team !== 'string') return res.status(400).json({message:'Team must be text'});
  await Employee.findByIdAndUpdate(req.params.id,{team:req.body.team});
  const employees = await Employee.find({});
  return res.json(employees);
});
export default router;
`,
  'server/model.js':`import mongoose from 'mongoose';
const employeeSchema = new mongoose.Schema({name:{type:String,required:true},team:String});
export const Employee = mongoose.model('Employee',employeeSchema);
`,
  'README.md':'# Synthetic staff directory\nLook up fictional employees and update their team assignments.\n'
};
module.exports = source;
