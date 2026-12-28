import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const {createServer}=await import(pathToFileURL(resolve('node_modules/vite/dist/node/index.js')))
const port=Number(new URL(process.env.CLIENT_URL).port)
const server=await createServer({server:{host:'127.0.0.1',port,strictPort:true,
  proxy:{'/api':{target:process.env.CODEDNA_DEFENSE_BACKEND}}}})
async function close(){await server.close();process.exit(0)}
process.on('message',m=>{if(m==='stop')void close()})
process.on('disconnect',()=>void close())
await server.listen()

