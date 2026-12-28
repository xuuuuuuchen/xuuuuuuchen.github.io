/* The protected ensemble runs entirely in this worker. No external resources. */
let session, python, chain=Promise.resolve();
async function initialise(data) {
 const status=message=>postMessage({type:'status',message});
 status('Loading the R57 ensemble…');
 const root=new URL('./',self.location.href);
 importScripts('ort/ort.wasm.min.js');
 ort.env.wasm.numThreads=1;
 ort.env.wasm.proxy=false;
 ort.env.wasm.wasmPaths=new URL('ort/',root).href;
 ort.env.logLevel='error';
 session=await ort.InferenceSession.create(new Uint8Array(data.model),{executionProviders:['wasm'],graphOptimizationLevel:'disabled'});
 data.model=null;
 const dims={history:[1,3,86],baseline:[1],current:[1,9],planned:[1,3,9],days:[1,3],step:[1,3]};
 self.dg_model_predict=async raw=>{
   const input=JSON.parse(raw),feeds={};
   for(const key of session.inputNames) {
     if(!input[key].every(Number.isFinite))throw new Error('Invalid model input.');
     feeds[key]=new ort.Tensor('float32',Float32Array.from(input[key]),dims[key]);
   }
   const result=await session.run(feeds);
   return JSON.stringify(Array.from(result.quantiles.data));
 };
 status('Preparing the local workspace…');
 importScripts('py/pyodide.js');
 python=await loadPyodide({indexURL:new URL('py/',root).href});
 await python.loadPackage(['numpy','pandas']);
 for(const [name,text] of Object.entries(data.files)){
   const path='/app/'+name;
   python.FS.mkdirTree(path.substring(0,path.lastIndexOf('/')));
   python.FS.writeFile(path,text);
 }
 await python.runPythonAsync("import sys\nsys.path.insert(0, '/app')\nfrom service import dispatch\n");
 postMessage({type:'ready'});
}
self.onmessage=event=>{
 const data=event.data;
 if(data.type==='init'){chain=initialise(data).catch(error=>postMessage({type:'error',error:'Browser startup failed: '+error.message}));return;}
 if(data.type!=='request')return;
 chain=chain.then(async()=>{
  try{python.globals.set('_request_path',data.path);python.globals.set('_request_body',data.body||'{}');
   const value=await python.runPythonAsync("await dispatch(_request_path, _request_body)");
   const result=JSON.parse(value);postMessage({type:'response',id:data.id,...result});
  }catch(error){postMessage({type:'response',id:data.id,status:422,body:{error:'The browser model could not process this entry.'}});console.error('DoseGuard browser request failed:',error.message);}
 });
};
