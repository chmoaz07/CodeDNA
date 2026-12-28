const {isCall,partsOf,property,reference,textOf,nameOf,localKey}=require('./context');
const libraries=new Set(['@reduxjs/toolkit/query','@reduxjs/toolkit/query/react']);
const imported=(context,unit,node,name)=>{
  const [module,symbol]=reference(context,unit,partsOf(node))?.split('#')||[];
  return libraries.has(module)&&symbol===name?module:null;
};
function returned(fn){
  if(!fn?.body)return null;
  if(fn.body.type!=='BlockStatement')return fn.body;
  const results=fn.body.body.filter(n=>n.type==='ReturnStatement');
  return results.length===1?results[0].argument:null;
}
function indexRtk(context){
  const hooks=new Map();
  function base(unit,node,depth=0){
    if(!node||depth>6)return null;
    if(isCall(node)&&imported(context,unit,node.callee,'fetchBaseQuery')){
      const value=property(node.arguments[0],'baseUrl');
      return value?textOf(context,unit,value):'';
    }
    const key=reference(context,unit,partsOf(node));
    const [file,symbol]=key?.split('#')||[];
    const declared=context.units.get(file);
    if(!declared)return null;
    if(declared.values.has(symbol))return base(declared,declared.values.get(symbol),depth+1);
    const wrapper=declared.definitions.get(symbol);
    if(!wrapper)return null;
    const first=wrapper.params[0]?.name;
    const forwards=declared.calls.filter(c=>c.owner===symbol&&c.node.arguments[0]?.name===first)
      .map(c=>base(declared,c.node.callee,depth+1)).filter(v=>v!==null);
    return forwards.length===1?forwards[0]:null;
  }
  for(const unit of context.units.values()){
    for(const [symbol,node] of unit.values){
      if(!isCall(node))continue;
      let rootUnit=unit,root=node;
      let module=imported(context,unit,node.callee,'createApi');
      if(!module&&nameOf(node.callee.property)==='injectEndpoints'){
        const target=reference(context,unit,partsOf(node.callee.object));
        const [file,key]=target?.split('#')||[];
        rootUnit=context.units.get(file);root=rootUnit?.values.get(key);
        if(isCall(root))module=imported(context,rootUnit,root.callee,'createApi');
      }
      if(module!=='@reduxjs/toolkit/query/react')continue;
      const prefix=base(rootUnit,property(root.arguments[0],'baseQuery'));
      const factory=property(node.arguments[0],'endpoints'),parameter=factory?.params?.[0]?.name;
      for(const e of returned(factory)?.properties||[]){
        if(e.computed||e.type!=='ObjectProperty')continue;
        const call=e.value,name=nameOf(e.key);
        if(!isCall(call)||typeof name!=='string')continue;
        const [builder,style]=partsOf(call.callee);
        if(!parameter||builder!==parameter||!['query','mutation'].includes(style))continue;
        const query=returned(property(call.arguments[0],'query'));
        const urlNode=query?.type==='ObjectExpression'?property(query,'url'):query;
        const method=query?.type==='ObjectExpression'?property(query,'method'):null;
        const verb=method?textOf(context,unit,method)?.toUpperCase():'GET';
        const url=textOf(context,unit,urlNode);
        const target=url&&/^https?:\/\//i.test(url)?url:prefix===null||url===null?null:
          prefix ? prefix.replace(/\/$/,'')+'/'+url.replace(/^\//,'') : url;
        hooks.set(localKey(unit,symbol+'.use'+name[0].toUpperCase()+name.slice(1)+(style==='query'?'Query':'Mutation')),
          {unit,node:call,verb,target,style});
      }
    }
  }
  return hooks;
}
module.exports={indexRtk};
