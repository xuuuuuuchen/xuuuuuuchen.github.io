const form=document.querySelector('form'),status=document.querySelector('#status'),button=form.querySelector('button');
async function decrypt(url,password){
 const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw new Error('The protected files could not be loaded.');
 const bytes=new Uint8Array(await response.arrayBuffer());if(new TextDecoder().decode(bytes.slice(0,4))!=='DGA1'||new DataView(bytes.buffer).getUint32(4)!==600000)throw new Error('Unsupported protected file.');
 const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(password.normalize('NFC')),'PBKDF2',false,['deriveKey']);
 const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:bytes.slice(8,24),iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['decrypt']);
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(24,36),additionalData:bytes.slice(0,36)},key,bytes.slice(36));
 return new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
form.addEventListener('submit',async event=>{
 event.preventDefault();button.disabled=true;status.textContent='Unlocking…';let password=document.querySelector('input').value;
 try{
  const base=new URL('./',location.href).href;
  const app=JSON.parse(new TextDecoder().decode(await decrypt(new URL('app.enc',base),password)));
  status.textContent='Loading the protected model…';
  const model=await decrypt(new URL('model.enc',base),password);password='';form.querySelector('input').value='';
  const worker=new Worker(new URL('worker.js',base));
  const ready=new Promise((resolve,reject)=>{worker.addEventListener('message',e=>{if(e.data.type==='status')status.textContent=e.data.message;if(e.data.type==='ready')resolve();if(e.data.type==='error')reject(new Error(e.data.error));});worker.addEventListener('error',e=>reject(new Error(e.message)));});
  worker.postMessage({type:'init',base,model,files:app.files,metadata:app.metadata},[model]);
  await ready;
  window.__DOSEGUARD_WORKER__=worker;
  document.open();document.write(app.html);document.close();window.scrollTo(0,0);
 }catch(error){password='';button.disabled=false;status.textContent=error.name==='OperationError'?'The password is incorrect.':error.message;}
});
