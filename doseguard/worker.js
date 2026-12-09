const originalConsoleError=console.error.bind(console);console.error=(...args)=>{if(args.some(x=>String(x).includes('LogEarlyWarning')&&String(x).includes('Unknown CPU vendor')))console.warn(...args);else originalConsoleError(...args);};
let session,python,chain=Promise.resolve();
function frameInputs(rows, m) {
 if(rows.length!==6) throw new Error('Exactly three observed and three decoder rows are required.');
 const center=m.target_normalizer.center_, scale=m.target_normalizer.scale_;
 const cats=[], cont=[];
 rows.forEach((row,t)=>{
  for(const name of m.categoricals){const table=m.categorical_encoders[name];const raw=String(row[name]);if(!(raw in table))throw new Error('Unknown category: '+name);cats.push(BigInt(table[raw]));}
  for(const name of m.reals){
   let value;
   if(name==='encoder_length')value=1;
   else if(name==='relative_time_idx')value=(t-3)/3;
   else if(name==='y_center')value=(center-m.scalers[name].mean_[0])/m.scalers[name].scale_[0];
   else if(name==='y_scale')value=(scale-m.scalers[name].mean_[0])/m.scalers[name].scale_[0];
   else if(name==='y')value=(Number(row[name])-center)/scale;
   else {const s=m.scalers[name];if(!s)throw new Error('Missing scaler: '+name);value=(Number(row[name])-s.mean_[0])/s.scale_[0];}
   if(!Number.isFinite(value))throw new Error('Nonfinite feature: '+name);cont.push(value);
  }
 });
 const nc=m.categoricals.length,nr=m.reals.length;
 return {
  encoder_cat:{type:'int64',data:BigInt64Array.from(cats.slice(0,3*nc)),dims:[1,3,nc]},
  decoder_cat:{type:'int64',data:BigInt64Array.from(cats.slice(3*nc)),dims:[1,3,nc]},
  encoder_cont:{type:'float32',data:Float32Array.from(cont.slice(0,3*nr)),dims:[1,3,nr]},
  decoder_cont:{type:'float32',data:Float32Array.from(cont.slice(3*nr)),dims:[1,3,nr]},
  encoder_lengths:{type:'int64',data:BigInt64Array.from([3n]),dims:[1]},
  decoder_lengths:{type:'int64',data:BigInt64Array.from([3n]),dims:[1]},
  target_scale:{type:'float64',data:Float64Array.from([center,scale]),dims:[1,2]}
 };
}

async function initialise(data){
 const status=message=>postMessage({type:'status',message});
 status('Preparing browser inference…');importScripts('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/ort.wasm.min.js');
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/';ort.env.logLevel='error';
 session=await ort.InferenceSession.create(new Uint8Array(data.model),{executionProviders:['wasm'],graphOptimizationLevel:'disabled'});data.model=null;
 self.dg_model_predict=async raw=>{
  const inputs=frameInputs(JSON.parse(raw),data.metadata),feeds={};
  for(const name of session.inputNames){const x=inputs[name];feeds[name]=new ort.Tensor(x.type,x.data,x.dims);}
  const result=await session.run(feeds),values=Array.from(result[session.outputNames[0]].data,Number);
  return JSON.stringify([values.slice(0,5),values.slice(5,10),values.slice(10,15)]);
 };
 status('Loading browser runtime (first visit may take a moment)…');
 importScripts('https://cdn.jsdelivr.net/pyodide/v0.29.3/full/pyodide.js');
 python=await loadPyodide({indexURL:'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/'});
 await python.loadPackage(['numpy','pandas']);
 for(const[name,text]of Object.entries(data.files)){const path='/app/'+name;python.FS.mkdirTree(path.substring(0,path.lastIndexOf('/')));python.FS.writeFile(path,text);}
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
