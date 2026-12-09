(()=>{
 const worker=window.__DOSEGUARD_WORKER__;if(!worker)throw new Error('Unlock DoseGuard before using this page.');
 const nativeFetch=window.fetch.bind(window);let nextId=0;const pending=new Map();
 worker.addEventListener('message',event=>{const m=event.data;if(m.type!=='response')return;const entry=pending.get(m.id);if(!entry)return;pending.delete(m.id);entry.resolve(new Response(JSON.stringify(m.body),{status:m.status,headers:{'Content-Type':'application/json'}}));});
 worker.addEventListener('error',()=>{for(const item of pending.values())item.reject(new Error('The browser model stopped. Reload and unlock DoseGuard.'));pending.clear();});
 window.fetch=(resource,options={})=>{
  const url=new URL(typeof resource==='string'?resource:resource.url,location.href);
  if(!url.pathname.startsWith('/api/'))return nativeFetch(resource,options);
  const id=++nextId;return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});worker.postMessage({type:'request',id,path:url.pathname,body:options.body||null});});
 };
})();
