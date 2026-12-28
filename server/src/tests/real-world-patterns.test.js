const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { toZip } = require('./fixtures/phase1/projects');

const run = (files) => analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });

describe('Real-world split-package MERN/MEAN static resolution & quality precision', () => {
  test('resolves split CRA + proxy + dynamic process.env.PORT + express-async-handler + Socket.IO + SPA fallback', async () => {
    const files = {
      'package.json': JSON.stringify({
        name: 'chat-workspace',
        dependencies: { express: '^4.17.1', mongoose: '^6.0.0', 'express-async-handler': '^1.2.0', 'socket.io': '^4.4.0' }
      }),
      'frontend/package.json': JSON.stringify({
        name: 'chat-ui',
        proxy: 'http://127.0.0.1:5000',
        dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', 'react-scripts': '5.0.1', axios: '^1.6.0', 'socket.io-client': '^4.7.0' }
      }),
      'frontend/src/UserListItem.jsx': `
        import React from 'react';
        export default function UserListItem({ handleFunction }) {
          return <div onClick={handleFunction}>User</div>;
        }
      `,
      'frontend/src/ChatPanel.jsx': `
        import React, { useState } from 'react';
        import axios from 'axios';
        import io from 'socket.io-client';
        import UserListItem from './UserListItem';
        export function ChatPanel() {
          const [name, setName] = useState('');
          const accessChat = async (userId) => {
            await axios.post('/api/chat', { userId });
          };
          const renameGroup = async () => {
            await axios.put('/api/chat/rename', { chatId: '1', chatName: name });
          };
          const uploadAvatar = async () => {
            await axios.post('https://api.cloudinary.com/v1_1/demo/image/upload', {});
          };
          return (
            <div>
              <UserListItem handleFunction={() => accessChat('u1')} />
              <button onClick={renameGroup}>Rename</button>
              <button onClick={uploadAvatar}>Upload</button>
            </div>
          );
        }
      `,
      'backend/models/Chat.js': `
        const mongoose = require('mongoose');
        module.exports = mongoose.model('Chat', new mongoose.Schema({ chatName: String, users: Array }));
      `,
      'backend/controllers/chatControllers.js': `
        const asyncHandler = require('express-async-handler');
        const Chat = require('../models/Chat');
        const accessChat = asyncHandler(async (req, res) => {
          try {
            const created = await Chat.create({ chatName: 'sender', users: [req.body.userId] });
            const full = await Chat.findOne({ _id: created._id }).populate('users', '-password');
            res.status(200).json(full);
          } catch (error) {
            res.status(400);
            throw new Error(error.message);
          }
        });
        const renameGroup = asyncHandler(async (req, res) => {
          const updated = await Chat.findByIdAndUpdate(req.body.chatId, { chatName: req.body.chatName }, { new: true })
            .populate('users', '-password');
          res.json(updated);
        });
        module.exports = { accessChat, renameGroup };
      `,
      'backend/routes/chatRoutes.js': `
        const express = require('express');
        const { accessChat, renameGroup } = require('../controllers/chatControllers');
        const router = express.Router();
        router.route('/').post(accessChat);
        router.route('/rename').put(renameGroup);
        module.exports = router;
      `,
      'backend/server.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const path = require('path');
        const chatRoutes = require('./routes/chatRoutes');
        const app = express();
        app.use('/api/chat', chatRoutes);
        if (process.env.NODE_ENV === 'production') {
          app.use(express.static(path.join(__dirname, '/frontend/build')));
          app.get('*', (req, res) => res.sendFile(path.resolve(__dirname, 'frontend', 'build', 'index.html')));
        }
        mongoose.connect(process.env.MONGO_URI);
        const PORT = process.env.PORT;
        const server = app.listen(PORT);
        require('socket.io')(server, { cors: { origin: 'http://localhost:3000' } });
      `
    };

    const result = await run(files);
    expect(result.compatibility.status).toBe('SUPPORTED');
    expect(result.compatibility.stack).toBe('MERN');
    expect(result.coverage.unresolvedRoutes).toBe(0);

    const byName = new Map(result.featureFlows.map((f) => [f.name, f]));
    expect(byName.get('POST /api/chat')?.status).toBe('RESOLVED');
    expect(byName.get('PUT /api/chat/rename')?.status).toBe('RESOLVED');
    // External host call must not emit a bogus NO_UNIQUE_ENDPOINT gap
    expect(result.entities.some((e) => e.kind === 'http_resolution' && e.facts?.reason === 'NO_UNIQUE_ENDPOINT')).toBe(false);
    // Socket.IO packages are captured in topology inventory
    expect(result.topology.inventory.map((i) => i.name)).toEqual(expect.arrayContaining(['socket.io', 'socket.io-client', 'express-async-handler']));
    // REL-01 recognizes express-async-handler + chained .populate() + try/catch { throw } + findByIdAndUpdate
    const rel01 = result.quality.ruleResults.find((r) => r.ruleId === 'REL-01');
    expect(rel01.outcome).toBe('OBSERVED_CONTROL');
    expect(rel01.unknown).toBe(0);
    expect(result.quality.findings.filter((f) => f.ruleId === 'REL-01' && f.outcome === 'POTENTIAL_ISSUE')).toHaveLength(0);
  });

  test('resolves split Vite + configured env base URL patterns (URL + "/api/..." and template literals)', async () => {
    const files = {
      'frontend/package.json': JSON.stringify({
        name: 'blog-ui',
        dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0', axios: '^1.6.0' }
      }),
      'frontend/src/url.js': 'export const URL = import.meta.env.VITE_URL;\n',
      'frontend/src/Login.jsx': `
        import React from 'react';
        import axios from 'axios';
        import { URL } from './url';
        export function Login() {
          const handleLogin = async () => axios.post(URL + '/api/auth/login', {});
          const loadPost = async (id) => axios.get(\`\${URL}/api/posts/\${id}\`);
          return <div><button onClick={handleLogin}>Login</button><button onClick={() => loadPost('1')}>Post</button></div>;
        }
      `,
      'backend/package.json': JSON.stringify({ name: 'blog-api', dependencies: { express: '^4.18.2', mongoose: '^8.0.0' } }),
      'backend/models/Post.js': "const mongoose = require('mongoose'); module.exports = mongoose.model('Post', new mongoose.Schema({ title: String }));",
      'backend/routes/auth.js': `
        const express = require('express');
        const Post = require('../models/Post');
        const router = express.Router();
        router.post('/login', async (req, res) => { const p = await Post.findOne({}); res.json(p); });
        module.exports = router;
      `,
      'backend/routes/posts.js': `
        const express = require('express');
        const Post = require('../models/Post');
        const router = express.Router();
        router.get('/:id', async (req, res) => { const p = await Post.findById(req.params.id); res.json(p); });
        module.exports = router;
      `,
      'backend/app.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const auth = require('./routes/auth');
        const posts = require('./routes/posts');
        const app = express();
        app.use('/api/auth', auth);
        app.use('/api/posts', posts);
        mongoose.connect(process.env.MONGO_URL);
        app.listen(5000);
      `
    };

    const result = await run(files);
    expect(result.compatibility.status).toBe('SUPPORTED');
    expect(result.coverage.flows.RESOLVED).toBe(2);
    expect(result.featureFlows.map((f) => f.name).sort()).toEqual(['GET /api/posts/:dynamic', 'POST /api/auth/login']);
  });
});
